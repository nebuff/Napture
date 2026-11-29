#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <iostream>
#include <set>
#include <string>
#include <vector>
#include "include/cef_app.h"
#include "include/cef_client.h"
#include "include/cef_scheme.h"
#include "include/cef_v8.h"
#include "include/views/cef_browser_view.h"
#include "include/views/cef_fill_layout.h"
#include "include/views/cef_window.h"
#include "include/views/cef_window_delegate.h"
#include "browser_window.h"
#include "native_store.h"
#include "scheme_handler.h"

#if defined(OS_WIN) || defined(_WIN32)
#include <windows.h>
#include <direct.h>
#define GetCurrentDir _getcwd
#else
#include <unistd.h>
#define GetCurrentDir getcwd
#endif

#if defined(__APPLE__)
#include <mach-o/dyld.h>
#include <cstdint>
#endif

namespace {

std::string GetCurrentWorkingDirectory() {
    char buff[FILENAME_MAX];
    if (GetCurrentDir(buff, FILENAME_MAX)) {
        return std::string(buff);
    }
    return "";
}

// Inside Napture.app the UI lives in Contents/Resources, and the working
// directory of a double-clicked app is not the bundle. Resolve it from the
// executable path so napture:// and ne:// find renderer/ and newebx/.
std::string GetAppRoot() {
#if defined(__APPLE__)
    char exe_path[4096];
    uint32_t size = sizeof(exe_path);
    if (_NSGetExecutablePath(exe_path, &size) == 0) {
        std::string exe(exe_path);
        size_t slash = exe.find_last_of('/');
        if (slash != std::string::npos) {
            return exe.substr(0, slash) + "/../Resources";
        }
    }
#endif
    return GetCurrentWorkingDirectory();
}

CefRefPtr<CefV8Value> CefValueToV8(CefRefPtr<CefValue> value) {
    if (!value) return CefV8Value::CreateNull();

    switch (value->GetType()) {
        case VTYPE_NULL:
        case VTYPE_INVALID:
            return CefV8Value::CreateNull();
        case VTYPE_BOOL:
            return CefV8Value::CreateBool(value->GetBool());
        case VTYPE_INT:
            return CefV8Value::CreateInt(value->GetInt());
        case VTYPE_DOUBLE:
            return CefV8Value::CreateDouble(value->GetDouble());
        case VTYPE_STRING:
            return CefV8Value::CreateString(value->GetString());
        case VTYPE_DICTIONARY: {
            CefRefPtr<CefDictionaryValue> dictionary = value->GetDictionary();
            CefRefPtr<CefV8Value> object = CefV8Value::CreateObject(nullptr, nullptr);
            if (!dictionary || !object) return CefV8Value::CreateNull();
            std::vector<CefString> keys;
            dictionary->GetKeys(keys);
            for (const CefString& key : keys) {
                object->SetValue(key, CefValueToV8(dictionary->GetValue(key)),
                                 V8_PROPERTY_ATTRIBUTE_NONE);
            }
            return object;
        }
        case VTYPE_LIST: {
            CefRefPtr<CefListValue> list = value->GetList();
            if (!list) return CefV8Value::CreateNull();
            CefRefPtr<CefV8Value> array = CefV8Value::CreateArray(
                static_cast<int>(list->GetSize()));
            for (size_t i = 0; i < list->GetSize(); ++i) {
                array->SetValue(static_cast<int>(i), CefValueToV8(list->GetValue(i)));
            }
            return array;
        }
        default:
            return CefV8Value::CreateNull();
    }
}

CefRefPtr<CefValue> V8ToCefValue(CefRefPtr<CefV8Value> value) {
    CefRefPtr<CefValue> result = CefValue::Create();
    if (!value || value->IsNull() || value->IsUndefined()) {
        result->SetNull();
        return result;
    }
    if (value->IsBool()) {
        result->SetBool(value->GetBoolValue());
    } else if (value->IsInt()) {
        result->SetInt(value->GetIntValue());
    } else if (value->IsUInt()) {
        result->SetInt(static_cast<int>(value->GetUIntValue()));
    } else if (value->IsDouble()) {
        result->SetDouble(value->GetDoubleValue());
    } else if (value->IsString()) {
        result->SetString(value->GetStringValue());
    } else if (value->IsArray()) {
        CefRefPtr<CefListValue> list = CefListValue::Create();
        for (int i = 0; i < value->GetArrayLength(); ++i) {
            list->SetValue(static_cast<size_t>(i), V8ToCefValue(value->GetValue(i)));
        }
        result->SetList(list);
    } else if (value->IsObject()) {
        CefRefPtr<CefDictionaryValue> dictionary = CefDictionaryValue::Create();
        std::vector<CefString> keys;
        value->GetKeys(keys);
        for (const CefString& key : keys) {
            dictionary->SetValue(key, V8ToCefValue(value->GetValue(key)));
        }
        result->SetDictionary(dictionary);
    } else {
        result->SetNull();
    }
    return result;
}

CefRefPtr<CefV8Value> ResolvedPromise(CefRefPtr<CefV8Value> value) {
    CefRefPtr<CefV8Value> promise = CefV8Value::CreatePromise();
    if (!promise) return value;
    promise->ResolvePromise(value);
    return promise;
}

bool ContainsIgnoreCase(const std::string& haystack, const std::string& needle) {
    if (needle.empty()) return true;
    std::string lower_haystack = haystack;
    std::string lower_needle = needle;
    std::transform(lower_haystack.begin(), lower_haystack.end(), lower_haystack.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    std::transform(lower_needle.begin(), lower_needle.end(), lower_needle.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return lower_haystack.find(lower_needle) != std::string::npos;
}

CefRefPtr<CefV8Value> HistoryToV8(CefRefPtr<CefListValue> history,
                                  const std::string& query) {
    struct HistoryItem {
        CefRefPtr<CefDictionaryValue> entry;
        double timestamp;
    };
    std::vector<HistoryItem> items;

    if (history) {
        for (size_t i = 0; i < history->GetSize(); ++i) {
            CefRefPtr<CefDictionaryValue> entry = history->GetDictionary(i);
            if (!entry) continue;
            const std::string url = entry->GetString("url").ToString();
            const std::string title = entry->GetString("title").ToString();
            if (!ContainsIgnoreCase(url, query) && !ContainsIgnoreCase(title, query)) {
                continue;
            }
            items.push_back({entry, entry->GetDouble("last_visited_timestamp")});
        }
    }

    std::sort(items.begin(), items.end(), [](const HistoryItem& a, const HistoryItem& b) {
        return a.timestamp > b.timestamp;
    });

    const size_t count = std::min<size_t>(items.size(), 50);
    CefRefPtr<CefV8Value> array = CefV8Value::CreateArray(static_cast<int>(count));
    for (size_t i = 0; i < count; ++i) {
        CefRefPtr<CefValue> item = CefValue::Create();
        item->SetDictionary(items[i].entry);
        array->SetValue(static_cast<int>(i), CefValueToV8(item));
    }
    return array;
}

int HistoryIdFromV8(CefRefPtr<CefV8Value> value) {
    if (!value) return 0;
    if (value->IsInt()) return value->GetIntValue();
    if (value->IsString()) {
        const std::string text = value->GetStringValue().ToString();
        char* end = nullptr;
        const long parsed = std::strtol(text.c_str(), &end, 10);
        if (end && *end == '\0') {
            return static_cast<int>(parsed);
        }
    }
    return 0;
}

CefRefPtr<CefListValue> RemoveHistoryIds(CefRefPtr<CefListValue> history,
                                         const std::set<int>& ids) {
    CefRefPtr<CefListValue> filtered = CefListValue::Create();
    if (history) {
        for (size_t i = 0; i < history->GetSize(); ++i) {
            CefRefPtr<CefDictionaryValue> entry = history->GetDictionary(i);
            if (entry && ids.count(entry->GetInt("id")) == 0) {
                filtered->SetDictionary(filtered->GetSize(), entry);
            }
        }
    }
    return filtered;
}

// V8 JavaScript Bridge Handler for naptureAPI in the UI
class NaptureV8Handler : public CefV8Handler {
public:
    NaptureV8Handler() {}

    bool Execute(const CefString& name,
                 CefRefPtr<CefV8Value> object,
                 const CefV8ValueList& arguments,
                 CefRefPtr<CefV8Value>& retval,
                 CefString& exception) override {
        
        CefRefPtr<CefBrowser> browser = CefV8Context::GetCurrentContext()->GetBrowser();
        if (!browser) return false;

        if (name == "getSettings") {
            CefRefPtr<CefValue> settings = CefValue::Create();
            settings->SetDictionary(LoadStoredSettings());
            retval = ResolvedPromise(CefValueToV8(settings));
            return true;
        }
        if (name == "saveSetting") {
            if (arguments.size() < 2 || !arguments[0]->IsString()) return false;
            CefRefPtr<CefDictionaryValue> settings = LoadStoredSettings();
            settings->SetValue(arguments[0]->GetStringValue(),
                               V8ToCefValue(arguments[1]));
            retval = ResolvedPromise(CefV8Value::CreateBool(SaveStoredSettings(settings)));
            return true;
        }
        if (name == "saveAllSettings") {
            if (arguments.empty() || !arguments[0]->IsObject()) return false;
            CefRefPtr<CefValue> value = V8ToCefValue(arguments[0]);
            retval = ResolvedPromise(CefV8Value::CreateBool(
                value && value->GetType() == VTYPE_DICTIONARY &&
                SaveStoredSettings(value->GetDictionary())));
            return true;
        }
        if (name == "resetAllSettings") {
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredSettings(CefDictionaryValue::Create())));
            return true;
        }
        if (name == "getHistory") {
            std::string query;
            if (!arguments.empty() && arguments[0]->IsString()) {
                query = arguments[0]->GetStringValue().ToString();
            }
            retval = ResolvedPromise(HistoryToV8(LoadStoredHistory(), query));
            return true;
        }
        if (name == "deleteHistoryItem") {
            if (arguments.empty()) return false;
            std::set<int> ids;
            ids.insert(HistoryIdFromV8(arguments[0]));
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredHistory(RemoveHistoryIds(LoadStoredHistory(), ids))));
            return true;
        }
        if (name == "deleteHistoryItems") {
            if (arguments.empty() || !arguments[0]->IsArray()) return false;
            std::set<int> ids;
            for (int i = 0; i < arguments[0]->GetArrayLength(); ++i) {
                ids.insert(HistoryIdFromV8(arguments[0]->GetValue(i)));
            }
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredHistory(RemoveHistoryIds(LoadStoredHistory(), ids))));
            return true;
        }
        if (name == "clearAllHistory") {
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredHistory(CefListValue::Create())));
            return true;
        }
        if (name == "clearBrowsingData") {
            bool clear_history = false;
            bool clear_cookies = false;
            bool clear_cache = false;
            if (!arguments.empty() && arguments[0]->IsObject()) {
                CefRefPtr<CefV8Value> history = arguments[0]->GetValue("history");
                CefRefPtr<CefV8Value> cookies = arguments[0]->GetValue("cookies");
                CefRefPtr<CefV8Value> cache = arguments[0]->GetValue("cache");
                clear_history = history && history->IsBool() && history->GetBoolValue();
                clear_cookies = cookies && cookies->IsBool() && cookies->GetBoolValue();
                clear_cache = cache && cache->IsBool() && cache->GetBoolValue();
            }
            if (clear_cookies || clear_cache) {
                CefRefPtr<CefProcessMessage> message =
                    CefProcessMessage::Create("clearBrowsingData");
                CefRefPtr<CefListValue> args = message->GetArgumentList();
                args->SetBool(0, clear_cookies);
                args->SetBool(1, clear_cache);
                browser->GetMainFrame()->SendProcessMessage(PID_BROWSER, message);
            }
            retval = ResolvedPromise(CefV8Value::CreateBool(
                !clear_history || SaveStoredHistory(CefListValue::Create())));
            return true;
        }
        if (name == "getRecentDownloads" || name == "getDownloadsHistory") {
            CefRefPtr<CefValue> downloads = CefValue::Create();
            downloads->SetList(LoadStoredDownloads());
            retval = ResolvedPromise(CefValueToV8(downloads));
            return true;
        }
        if (name == "clearDownloadsHistory") {
            CefRefPtr<CefListValue> downloads = LoadStoredDownloads();
            CefRefPtr<CefListValue> active = CefListValue::Create();
            for (size_t i = 0; i < downloads->GetSize(); ++i) {
                CefRefPtr<CefDictionaryValue> entry = downloads->GetDictionary(i);
                if (entry && !entry->GetBool("completed") && !entry->GetBool("cancelled")) {
                    active->SetDictionary(active->GetSize(), entry);
                }
            }
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredDownloads(active)));
            return true;
        }
        if (name == "deleteDownloadItem") {
            if (arguments.empty()) return false;
            const std::string id = arguments[0]->IsString()
                ? arguments[0]->GetStringValue().ToString()
                : std::to_string(HistoryIdFromV8(arguments[0]));
            CefRefPtr<CefListValue> downloads = LoadStoredDownloads();
            CefRefPtr<CefListValue> filtered = CefListValue::Create();
            for (size_t i = 0; i < downloads->GetSize(); ++i) {
                CefRefPtr<CefDictionaryValue> entry = downloads->GetDictionary(i);
                if (entry && entry->GetString("id").ToString() != id) {
                    filtered->SetDictionary(filtered->GetSize(), entry);
                }
            }
            retval = ResolvedPromise(CefV8Value::CreateBool(
                SaveStoredDownloads(filtered)));
            return true;
        }
        if (name == "cancelDownload" || name == "pauseDownload" || name == "resumeDownload") {
            if (arguments.empty()) return false;
            CefRefPtr<CefProcessMessage> message = CefProcessMessage::Create(name);
            message->GetArgumentList()->SetString(0, arguments[0]->GetStringValue());
            browser->GetMainFrame()->SendProcessMessage(PID_BROWSER, message);
            retval = ResolvedPromise(CefV8Value::CreateBool(true));
            return true;
        }

        CefRefPtr<CefProcessMessage> msg = CefProcessMessage::Create(name);
        CefRefPtr<CefListValue> args = msg->GetArgumentList();

        for (size_t i = 0; i < arguments.size(); ++i) {
            if (arguments[i]->IsString()) {
                args->SetString(i, arguments[i]->GetStringValue());
            } else if (arguments[i]->IsInt()) {
                args->SetInt(i, arguments[i]->GetIntValue());
            } else if (arguments[i]->IsBool()) {
                args->SetBool(i, arguments[i]->GetBoolValue());
            }
        }

        browser->GetMainFrame()->SendProcessMessage(PID_BROWSER, msg);
        return true;
    }

private:
    IMPLEMENT_REFCOUNTING(NaptureV8Handler);
};

} // namespace

class NaptureWindowDelegate : public CefWindowDelegate {
public:
    explicit NaptureWindowDelegate(CefRefPtr<NaptureBrowserClient> client)
        : client_(client) {}

    void OnWindowCreated(CefRefPtr<CefWindow> window) override {
        client_->SetWindow(window);
        window->SetTitle("Napture");
        window->SetBounds(CefRect(100, 100, 1280, 800));

        CefBrowserSettings settings;
        CefRefPtr<CefBrowserView> view = CefBrowserView::CreateBrowserView(
            client_, "napture://chrome/index.html", settings, nullptr, nullptr, nullptr);
        if (view) {
            window->AddChildView(view);
            window->SetToFillLayout();
        } else {
            std::cerr << "[Napture Engine] Failed to create the UI browser view." << std::endl;
        }

        window->Show();
    }

    void OnWindowBoundsChanged(CefRefPtr<CefWindow> window,
                               const CefRect& new_bounds) override {
        client_->OnWindowBoundsChanged(new_bounds);
    }

    void OnWindowDestroyed(CefRefPtr<CefWindow> window) override {
        client_->SetWindow(nullptr);
    }

private:
    CefRefPtr<NaptureBrowserClient> client_;

    IMPLEMENT_REFCOUNTING(NaptureWindowDelegate);
};

class NaptureApp : public CefApp,
                   public CefBrowserProcessHandler,
                   public CefRenderProcessHandler {
public:
    NaptureApp() : app_root_(GetAppRoot()) {}

    // CefApp methods
    CefRefPtr<CefBrowserProcessHandler> GetBrowserProcessHandler() override { return this; }
    CefRefPtr<CefRenderProcessHandler> GetRenderProcessHandler() override { return this; }

    void OnRegisterCustomSchemes(CefRawPtr<CefSchemeRegistrar> registrar) override {
        RegisterNaptureCustomSchemes(registrar);
    }

    // CefBrowserProcessHandler methods
    void OnContextInitialized() override {
        std::cout << "[Napture Engine] Registering custom scheme factory..." << std::endl;
        CefRegisterSchemeHandlerFactory("napture", "chrome", new NaptureSchemeHandlerFactory(app_root_));
        CefRegisterSchemeHandlerFactory("ne", "", new NaptureSchemeHandlerFactory(app_root_));

        std::cout << "[Napture Engine] Creating primary browser window..." << std::endl;
        browser_client_ = new NaptureBrowserClient();
        CefWindow::CreateTopLevelWindow(new NaptureWindowDelegate(browser_client_));
    }

    // CefRenderProcessHandler methods
    void OnContextCreated(CefRefPtr<CefBrowser> browser,
                          CefRefPtr<CefFrame> frame,
                          CefRefPtr<CefV8Context> context) override {
        
        std::string current_url = frame->GetURL().ToString();

        // Strictly expose naptureAPI only to internal napture:// pages, protecting external websites
        if (current_url.find("napture://") == 0 || current_url.find("ne://") == 0) {
            CefRefPtr<CefV8Value> global = context->GetGlobal();
            CefRefPtr<CefV8Value> api_obj = CefV8Value::CreateObject(nullptr, nullptr);
            CefRefPtr<CefV8Handler> handler = new NaptureV8Handler();

            const std::vector<std::string> methods = {
                "createTab", "switchTab", "closeTab", "navigate",
                "goBack", "goForward", "reload", "resizeViewContents",
                "getSettings", "saveSetting", "saveAllSettings", "resetAllSettings",
                "getHistory", "deleteHistoryItem", "deleteHistoryItems",
                "clearAllHistory", "clearBrowsingData", "getRecentDownloads",
                "getDownloadsHistory", "clearDownloadsHistory", "deleteDownloadItem",
                "cancelDownload", "pauseDownload", "resumeDownload"
            };

            for (const auto& method : methods) {
                CefRefPtr<CefV8Value> func = CefV8Value::CreateFunction(method, handler);
                api_obj->SetValue(method, func, V8_PROPERTY_ATTRIBUTE_READONLY);
            }

            global->SetValue("naptureAPI", api_obj, V8_PROPERTY_ATTRIBUTE_READONLY);
        }
    }

private:
    std::string app_root_;
    CefRefPtr<NaptureBrowserClient> browser_client_;

    IMPLEMENT_REFCOUNTING(NaptureApp);
};

#if defined(OS_WIN) || defined(_WIN32)
int APIENTRY wWinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, LPTSTR lpCmdLine, int nCmdShow) {
    CefMainArgs main_args(hInstance);
#else
int main(int argc, char* argv[]) {
    CefMainArgs main_args(argc, argv);
#endif

    std::cout << "[Napture Engine] Starting Napture Chromium Core..." << std::endl;

    int exit_code = CefExecuteProcess(main_args, nullptr, nullptr);
    if (exit_code >= 0) {
        return exit_code;
    }

    CefSettings settings;
    settings.no_sandbox = true;
    settings.multi_threaded_message_loop = false;

    CefRefPtr<NaptureApp> app(new NaptureApp);

    if (!CefInitialize(main_args, settings, app.get(), nullptr)) {
        std::cerr << "[Napture Engine] Failed to initialize CEF." << std::endl;
        return -1;
    }

    std::cout << "[Napture Engine] Message loop running..." << std::endl;
    CefRunMessageLoop();

    std::cout << "[Napture Engine] Shutting down..." << std::endl;
    CefShutdown();
    return 0;
}
