// Minimal CEF Chrome-runtime probe.
//
// This is deliberately separate from the Napture shell. It exists to answer one
// question: can CEF's Chrome runtime load a Chromium extension and run its
// content script while using Napture's own toolbar? Launch it under a display
// (or Xvfb) with:
//
//   NAPTURE_PROBE_URL=http://127.0.0.1:8123/index.html \
//   NAPTURE_PROBE_EXTENSION=/absolute/path/to/unpacked-extension \
//   ./napture-chrome-probe
//
// The probe logs PROBE_LOAD:, PROBE_TITLE: and PROBE_CONSOLE: lines so CI can
// assert that the extension actually executed.

#include <cstdlib>
#include <iostream>
#include <string>

#include "include/cef_app.h"
#include "include/cef_client.h"
#include "include/cef_command_line.h"
#include "include/cef_display_handler.h"
#include "include/cef_life_span_handler.h"
#include "include/cef_load_handler.h"
#include "include/internal/cef_types_runtime.h"
#include "include/views/cef_browser_view.h"
#include "include/views/cef_browser_view_delegate.h"
#include "include/views/cef_fill_layout.h"
#include "include/views/cef_window.h"
#include "include/views/cef_window_delegate.h"

namespace {

std::string Env(const char* name, const char* fallback) {
    const char* value = std::getenv(name);
    return value && *value ? std::string(value) : std::string(fallback);
}

class ProbeClient : public CefClient,
                    public CefLifeSpanHandler,
                    public CefLoadHandler,
                    public CefDisplayHandler {
public:
    CefRefPtr<CefLifeSpanHandler> GetLifeSpanHandler() override { return this; }
    CefRefPtr<CefLoadHandler> GetLoadHandler() override { return this; }
    CefRefPtr<CefDisplayHandler> GetDisplayHandler() override { return this; }

    void OnAfterCreated(CefRefPtr<CefBrowser> browser) override {
        std::cout << "PROBE_BROWSER_CREATED:" << browser->GetIdentifier() << std::endl;
    }

    void OnLoadEnd(CefRefPtr<CefBrowser> browser,
                   CefRefPtr<CefFrame> frame,
                   int http_status_code) override {
        if (frame && frame->IsMain()) {
            const std::string loaded_url = frame->GetURL().ToString();
            std::cout << "PROBE_LOAD:" << loaded_url << std::endl;

            // Ask Chrome's extension management API what it sees. This runs
            // in the chrome://extensions page, after its own scripts load.
            if (loaded_url.rfind("chrome://extensions", 0) == 0) {
                frame->ExecuteJavaScript(
                    "setTimeout(function() {"
                    "  try {"
                    "    if (window.chrome && chrome.management && chrome.management.getAll) {"
                    "      chrome.management.getAll(function(list) {"
                    "        console.log('PROBE_EXTENSIONS:' + list.map(function(e) { return e.name; }).join('|'));"
                    "      });"
                    "    } else {"
                    "      console.log('PROBE_EXTENSIONS_API_MISSING');"
                    "    }"
                    "  } catch (e) {"
                    "    console.log('PROBE_EXTENSIONS_ERROR:' + e.message);"
                    "  }"
                    "}, 2000);",
                    loaded_url, 0);
            }
        }
    }

    void OnTitleChange(CefRefPtr<CefBrowser> browser,
                       const CefString& title) override {
        std::cout << "PROBE_TITLE:" << title.ToString() << std::endl;
    }

    bool OnConsoleMessage(CefRefPtr<CefBrowser> browser,
                          cef_log_severity_t level,
                          const CefString& message,
                          const CefString& source,
                          int line) override {
        std::cout << "PROBE_CONSOLE:" << message.ToString() << std::endl;
        return false;
    }

private:
    IMPLEMENT_REFCOUNTING(ProbeClient);
};

class ProbeBrowserViewDelegate : public CefBrowserViewDelegate {
public:
    cef_runtime_style_t GetBrowserRuntimeStyle() override {
        return CEF_RUNTIME_STYLE_CHROME;
    }

    ChromeToolbarType GetChromeToolbarType(
        CefRefPtr<CefBrowserView> browser_view) override {
        // Chrome style is required for extensions. CEF_CTT_NONE lets us check
        // whether Napture can keep its own toolbar instead of Chrome's.
        const std::string toolbar = Env("NAPTURE_PROBE_TOOLBAR", "normal");
        return toolbar == "none" ? CEF_CTT_NONE : CEF_CTT_NORMAL;
    }

private:
    IMPLEMENT_REFCOUNTING(ProbeBrowserViewDelegate);
};

class ProbeWindowDelegate : public CefWindowDelegate {
public:
    ProbeWindowDelegate(CefRefPtr<ProbeClient> client,
                        const std::string& url)
        : client_(client), url_(url) {}

    cef_runtime_style_t GetWindowRuntimeStyle() override {
        return CEF_RUNTIME_STYLE_CHROME;
    }

    void OnWindowCreated(CefRefPtr<CefWindow> window) override {
        window->SetTitle("Napture CEF Chrome Runtime Probe");
        window->SetBounds(CefRect(40, 40, 1280, 900));

        CefBrowserSettings settings;
        CefRefPtr<CefBrowserView> view = CefBrowserView::CreateBrowserView(
            client_, url_, settings, nullptr, nullptr,
            new ProbeBrowserViewDelegate());
        if (view) {
            window->AddChildView(view);
            window->SetToFillLayout();
        } else {
            std::cerr << "PROBE_ERROR:Could not create BrowserView" << std::endl;
        }

        window->Show();
    }

    void OnWindowDestroyed(CefRefPtr<CefWindow> window) override {
        client_ = nullptr;
    }

private:
    CefRefPtr<ProbeClient> client_;
    std::string url_;
    IMPLEMENT_REFCOUNTING(ProbeWindowDelegate);
};

class ProbeApp : public CefApp, public CefBrowserProcessHandler {
public:
    explicit ProbeApp(const std::string& url) : url_(url) {}

    CefRefPtr<CefBrowserProcessHandler> GetBrowserProcessHandler() override {
        return this;
    }

    void OnBeforeCommandLineProcessing(
        const CefString& process_type,
        CefRefPtr<CefCommandLine> command_line) override {
        if (!process_type.empty()) return;

        // Keep the probe runnable on CI runners without user namespaces or a
        // GPU. These are probe-only switches.
        command_line->AppendSwitch("no-sandbox");
        command_line->AppendSwitch("disable-gpu");
        command_line->AppendSwitch("disable-dev-shm-usage");

        const std::string extension = Env("NAPTURE_PROBE_EXTENSION", "");
        if (!extension.empty()) {
            command_line->AppendSwitchWithValue("load-extension", extension);
        }
    }

    void OnContextInitialized() override {
        std::cout << "PROBE_TOOLBAR:"
                  << Env("NAPTURE_PROBE_TOOLBAR", "normal") << std::endl;
        client_ = new ProbeClient();
        CefWindow::CreateTopLevelWindow(
            new ProbeWindowDelegate(client_, url_));
    }

private:
    std::string url_;
    CefRefPtr<ProbeClient> client_;
    IMPLEMENT_REFCOUNTING(ProbeApp);
};

} // namespace

int main(int argc, char* argv[]) {
    CefMainArgs main_args(argc, argv);
    CefRefPtr<ProbeApp> app(new ProbeApp(
        Env("NAPTURE_PROBE_URL", "chrome://extensions")));

    int exit_code = CefExecuteProcess(main_args, app, nullptr);
    if (exit_code >= 0) return exit_code;

    CefSettings settings;
    settings.no_sandbox = true;
    settings.log_severity = LOGSEVERITY_INFO;
    CefString(&settings.cache_path).FromString(
        Env("NAPTURE_PROBE_PROFILE", "/tmp/napture-cef-chrome-probe"));

    if (!CefInitialize(main_args, settings, app, nullptr)) {
        std::cerr << "PROBE_ERROR:CefInitialize failed" << std::endl;
        return 1;
    }

    std::cout << "PROBE_STARTED:" << std::endl;
    CefRunMessageLoop();
    CefShutdown();
    std::cout << "PROBE_STOPPED:" << std::endl;
    return 0;
}
