#include "browser_window.h"
#include "native_store.h"
#include "include/cef_app.h"
#include "include/cef_cookie.h"
#include "include/cef_parser.h"
#include "include/cef_request_context.h"
#include <algorithm>
#include <chrono>
#include <filesystem>
#include <iostream>
#include <sstream>

NaptureBrowserClient::NaptureBrowserClient() {}

void NaptureBrowserClient::OnAfterCreated(CefRefPtr<CefBrowser> browser) {
    browser_count_++;

    if (!ui_browser_) {
        ui_browser_ = browser;
        std::cout << "[Napture Engine] UI Browser created with ID: " << browser->GetIdentifier() << std::endl;
        return;
    }

    if (!pending_tab_ids_.empty()) {
        const std::string tab_id = pending_tab_ids_.front();
        pending_tab_ids_.pop_front();
        tab_browsers_[tab_id] = browser;
        browser_id_to_tab_id_[browser->GetIdentifier()] = tab_id;
        std::cout << "[Napture Engine] Tab browser created: " << tab_id << std::endl;
    }
}

bool NaptureBrowserClient::DoClose(CefRefPtr<CefBrowser> browser) {
    return false;
}

void NaptureBrowserClient::OnBeforeClose(CefRefPtr<CefBrowser> browser) {
    browser_count_--;

    int browser_id = browser->GetIdentifier();
    auto it = browser_id_to_tab_id_.find(browser_id);
    if (it != browser_id_to_tab_id_.end()) {
        std::string tab_id = it->second;
        tab_browsers_.erase(tab_id);
        tab_views_.erase(tab_id);
        DestroyTabOverlay(tab_id);
        browser_id_to_tab_id_.erase(it);
        if (active_tab_id_ == tab_id) {
            active_tab_id_.clear();
        }
    }

    if (ui_browser_ && ui_browser_->IsSame(browser)) {
        ui_browser_ = nullptr;
    }
}

void NaptureBrowserClient::OnTitleChange(CefRefPtr<CefBrowser> browser, const CefString& title) {
    if (ui_browser_ && browser->IsSame(ui_browser_)) {
        // Set main window title if applicable
        return;
    }

    int browser_id = browser->GetIdentifier();
    auto it = browser_id_to_tab_id_.find(browser_id);
    if (it != browser_id_to_tab_id_.end()) {
        std::stringstream ss;
        ss << "{\"tabId\":\"" << it->second << "\",\"title\":\"" << title.ToString() << "\"}";
        SendToUI("tab-title-updated", ss.str());

        if (browser->GetMainFrame()) {
            UpdateHistoryTitle(
                browser->GetMainFrame()->GetURL().ToString(), title.ToString());
        }
    }
}

void NaptureBrowserClient::OnAddressChange(CefRefPtr<CefBrowser> browser, CefRefPtr<CefFrame> frame, const CefString& url) {
    if (ui_browser_ && browser->IsSame(ui_browser_)) return;

    if (frame->IsMain()) {
        int browser_id = browser->GetIdentifier();
        auto it = browser_id_to_tab_id_.find(browser_id);
        if (it != browser_id_to_tab_id_.end()) {
            std::stringstream ss;
            ss << "{\"tabId\":\"" << it->second << "\",\"url\":\"" << url.ToString() << "\"}";
            SendToUI("tab-navigated", ss.str());
            RecordHistoryVisit(url.ToString(), "");
        }
    }
}

void NaptureBrowserClient::OnFaviconURLChange(CefRefPtr<CefBrowser> browser, const std::vector<CefString>& icon_urls) {
    if (ui_browser_ && browser->IsSame(ui_browser_)) return;

    if (!icon_urls.empty()) {
        int browser_id = browser->GetIdentifier();
        auto it = browser_id_to_tab_id_.find(browser_id);
        if (it != browser_id_to_tab_id_.end()) {
            std::stringstream ss;
            ss << "{\"tabId\":\"" << it->second << "\",\"favicon\":\"" << icon_urls[0].ToString() << "\"}";
            SendToUI("tab-favicon-updated", ss.str());
        }
    }
}

void NaptureBrowserClient::OnLoadingStateChange(CefRefPtr<CefBrowser> browser, bool isLoading, bool canGoBack, bool canGoForward) {
    if (ui_browser_ && browser->IsSame(ui_browser_)) return;

    int browser_id = browser->GetIdentifier();
    auto it = browser_id_to_tab_id_.find(browser_id);
    if (it != browser_id_to_tab_id_.end()) {
        std::stringstream ss;
        ss << "{\"tabId\":\"" << it->second << "\",\"isLoading\":" << (isLoading ? "true" : "false")
           << ",\"loading\":" << (isLoading ? "true" : "false")
           << ",\"canGoBack\":" << (canGoBack ? "true" : "false")
           << ",\"canGoForward\":" << (canGoForward ? "true" : "false") << "}";
        SendToUI("tab-loading-state", ss.str());
    }
}

void NaptureBrowserClient::OnBeforeContextMenu(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefContextMenuParams> params,
    CefRefPtr<CefMenuModel> model) {
    if (ui_browser_ && browser->IsSame(ui_browser_)) return;

    constexpr int kBack = 1;
    constexpr int kForward = 2;
    constexpr int kReload = 3;

    model->Clear();
    model->AddItem(kBack, "Back");
    model->SetEnabled(kBack, browser->CanGoBack());
    model->AddItem(kForward, "Forward");
    model->SetEnabled(kForward, browser->CanGoForward());
    model->AddSeparator();
    model->AddItem(kReload, "Reload");
}

bool NaptureBrowserClient::OnContextMenuCommand(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefRefPtr<CefContextMenuParams> params,
    int command_id,
    EventFlags event_flags) {
    switch (command_id) {
        case 1:
            if (browser->CanGoBack()) browser->GoBack();
            return true;
        case 2:
            if (browser->CanGoForward()) browser->GoForward();
            return true;
        case 3:
            browser->Reload();
            return true;
        default:
            return false;
    }
}

std::string NaptureBrowserClient::DownloadId(CefRefPtr<CefDownloadItem> item) {
    return std::to_string(item ? item->GetId() : 0);
}

namespace {

std::string FormatDownloadSize(int64_t bytes) {
    if (bytes <= 0) return "";
    const char* units[] = {"B", "KB", "MB", "GB"};
    double value = static_cast<double>(bytes);
    int unit = 0;
    while (value >= 1024.0 && unit < 3) {
        value /= 1024.0;
        ++unit;
    }
    std::stringstream stream;
    stream.setf(std::ios::fixed);
    stream.precision(value >= 10.0 ? 0 : 1);
    stream << value << ' ' << units[unit];
    return stream.str();
}

} // namespace

void NaptureBrowserClient::UpdateDownloadRecord(
    CefRefPtr<CefDownloadItem> item, bool force_complete) {
    if (!item || !item->IsValid()) return;

    const std::string id = DownloadId(item);
    CefRefPtr<CefListValue> downloads = LoadStoredDownloads();
    CefRefPtr<CefDictionaryValue> record;

    for (size_t i = 0; i < downloads->GetSize(); ++i) {
        CefRefPtr<CefDictionaryValue> entry = downloads->GetDictionary(i);
        if (entry && entry->GetString("id").ToString() == id) {
            record = entry;
            break;
        }
    }

    if (!record) {
        record = CefDictionaryValue::Create();
        record->SetString("id", id);
        record->SetString("name", item->GetSuggestedFileName());
        record->SetString("url", item->GetURL());
        record->SetString("path", item->GetFullPath());
        record->SetDouble("timestamp", static_cast<double>(
            std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::system_clock::now().time_since_epoch()).count()));
        CefRefPtr<CefListValue> prepended = CefListValue::Create();
        prepended->SetDictionary(0, record);
        for (size_t i = 0; i < downloads->GetSize(); ++i) {
            prepended->SetDictionary(prepended->GetSize(), downloads->GetDictionary(i));
        }
        downloads = prepended;
    }

    const bool complete = force_complete || item->IsComplete();
    const bool cancelled = item->IsCanceled();
    const int received = static_cast<int>(item->GetReceivedBytes());
    const int total = static_cast<int>(item->GetTotalBytes());
    const int progress = total > 0 ? (received * 100) / total : 0;

    record->SetString("name", item->GetSuggestedFileName());
    record->SetString("path", item->GetFullPath());
    record->SetString("url", item->GetURL());
    record->SetInt("progress", progress);
    record->SetBool("completed", complete && !cancelled);
    record->SetBool("cancelled", cancelled);
    record->SetBool("paused", item->IsPaused());
    record->SetString("sizeStr", FormatDownloadSize(item->GetTotalBytes()));
    record->SetString("timeStr", cancelled ? "Cancelled" : (complete ? "Just now" : "Downloading..."));

    SaveStoredDownloads(downloads);
    SendDownloadList();
}

void NaptureBrowserClient::SendDownloadList() {
    CefRefPtr<CefValue> value = CefValue::Create();
    value->SetList(LoadStoredDownloads());
    SendToUI("download-updated", CefWriteJSON(value, JSON_WRITER_DEFAULT).ToString());
}

bool NaptureBrowserClient::OnBeforeDownload(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefDownloadItem> download_item,
    const CefString& suggested_name,
    CefRefPtr<CefBeforeDownloadCallback> callback) {
    std::string directory = GetDefaultDownloadsDirectory();
    CefRefPtr<CefDictionaryValue> settings = LoadStoredSettings();
    if (settings && !settings->GetString("downloadPath").empty()) {
        directory = settings->GetString("downloadPath").ToString();
    }

    std::error_code error;
    std::filesystem::create_directories(directory, error);
    const std::filesystem::path path =
        std::filesystem::path(directory) / suggested_name.ToString();

    download_callbacks_[DownloadId(download_item)] = callback;
    UpdateDownloadRecord(download_item, false);
    callback->Continue(path.string(), false);
    return true;
}

void NaptureBrowserClient::OnDownloadUpdated(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefDownloadItem> download_item,
    CefRefPtr<CefDownloadItemCallback> callback) {
    if (!download_item) return;

    const std::string id = DownloadId(download_item);
    if (download_item->IsComplete() || download_item->IsCanceled() ||
        download_item->IsInterrupted()) {
        download_callbacks_.erase(id);
        UpdateDownloadRecord(download_item, download_item->IsComplete());
    } else {
        download_callbacks_[id] = callback;
        UpdateDownloadRecord(download_item, false);
    }
}

bool NaptureBrowserClient::OnProcessMessageReceived(
    CefRefPtr<CefBrowser> browser,
    CefRefPtr<CefFrame> frame,
    CefProcessId source_process,
    CefRefPtr<CefProcessMessage> message) {

    std::string name = message->GetName().ToString();
    CefRefPtr<CefListValue> args = message->GetArgumentList();

    if (name == "createTab") {
        std::string tab_id = args->GetString(0).ToString();
        std::string url = args->GetString(1).ToString();
        CreateTab(tab_id, url);
        return true;
    } else if (name == "switchTab") {
        std::string tab_id = args->GetString(0).ToString();
        SwitchTab(tab_id);
        return true;
    } else if (name == "closeTab") {
        std::string tab_id = args->GetString(0).ToString();
        CloseTab(tab_id);
        return true;
    } else if (name == "navigate") {
        std::string url = args->GetString(0).ToString();
        Navigate(url);
        return true;
    } else if (name == "goBack") {
        GoBack();
        return true;
    } else if (name == "goForward") {
        GoForward();
        return true;
    } else if (name == "reload") {
        Reload();
        return true;
    } else if (name == "resizeViewContents") {
        int x = args->GetInt(0);
        int y = args->GetInt(1);
        int w = args->GetInt(2);
        int h = args->GetInt(3);
        ResizeView(x, y, w, h);
        return true;
    } else if (name == "cancelDownload" || name == "pauseDownload" || name == "resumeDownload") {
        const std::string id = args->GetString(0).ToString();
        auto it = download_callbacks_.find(id);
        if (it != download_callbacks_.end() && it->second) {
            if (name == "cancelDownload") it->second->Cancel();
            else if (name == "pauseDownload") it->second->Pause();
            else it->second->Resume();
            if (name == "cancelDownload") download_callbacks_.erase(it);
            return true;
        }
        return false;
    } else if (name == "clearBrowsingData") {
        if (args->GetBool(0)) {
            CefRefPtr<CefCookieManager> cookies =
                CefCookieManager::GetGlobalManager(nullptr);
            if (cookies) cookies->DeleteCookies("", "", nullptr);
        }
        if (args->GetBool(1)) {
            CefRefPtr<CefRequestContext> context = CefRequestContext::GetGlobalContext();
            if (context) context->ClearHttpCache(nullptr);
        }
        return true;
    }

    return false;
}

void NaptureBrowserClient::CreateTab(const std::string& tab_id, const std::string& url) {
    if (!window_) {
        std::cerr << "[Napture Engine] Cannot create tab before the window exists: " << tab_id << std::endl;
        return;
    }

    std::string target_url = url.empty() ? "https://www.google.com" : url;
    CefBrowserSettings settings;

    // The browser is created when the view is added to the window, so queue the
    // id first; OnAfterCreated will associate the new browser with this tab.
    pending_tab_ids_.push_back(tab_id);
    CefRefPtr<CefBrowserView> view = CefBrowserView::CreateBrowserView(
        this, target_url, settings, nullptr, nullptr, nullptr);
    if (!view) {
        pending_tab_ids_.erase(
            std::remove(pending_tab_ids_.begin(), pending_tab_ids_.end(), tab_id),
            pending_tab_ids_.end());
        std::cerr << "[Napture Engine] Failed to create tab view: " << tab_id << std::endl;
        return;
    }

    CefRefPtr<CefOverlayController> overlay = window_->AddOverlayView(
        view, CEF_DOCKING_MODE_CUSTOM, true);
    if (!overlay) {
        pending_tab_ids_.erase(
            std::remove(pending_tab_ids_.begin(), pending_tab_ids_.end(), tab_id),
            pending_tab_ids_.end());
        std::cerr << "[Napture Engine] Failed to attach tab view: " << tab_id << std::endl;
        return;
    }

    overlay->SetBounds(CefRect(
        view_bounds_.x, view_bounds_.y, view_bounds_.width, view_bounds_.height));
    overlay->SetVisible(true);

    tab_views_[tab_id] = view;
    tab_overlays_[tab_id] = overlay;
    active_tab_id_ = tab_id;
}

void NaptureBrowserClient::SwitchTab(const std::string& tab_id) {
    if (active_tab_id_ == tab_id) return;

    auto previous = tab_overlays_.find(active_tab_id_);
    if (previous != tab_overlays_.end()) {
        previous->second->SetVisible(false);
    }

    active_tab_id_ = tab_id;
    auto next = tab_overlays_.find(tab_id);
    if (next != tab_overlays_.end()) {
        next->second->SetBounds(CefRect(
            view_bounds_.x, view_bounds_.y, view_bounds_.width, view_bounds_.height));
        next->second->SetVisible(true);
    }
}

void NaptureBrowserClient::CloseTab(const std::string& tab_id) {
    auto it = tab_browsers_.find(tab_id);
    if (it != tab_browsers_.end() && it->second) {
        it->second->GetHost()->CloseBrowser(true);
    }

    tab_views_.erase(tab_id);
    DestroyTabOverlay(tab_id);
    tab_browsers_.erase(tab_id);
    if (active_tab_id_ == tab_id) {
        active_tab_id_.clear();
    }
}

void NaptureBrowserClient::Navigate(const std::string& url) {
    CefRefPtr<CefBrowser> active = GetActiveTabBrowser();
    if (active && active->GetMainFrame()) {
        active->GetMainFrame()->LoadURL(url);
    }
}

void NaptureBrowserClient::GoBack() {
    CefRefPtr<CefBrowser> active = GetActiveTabBrowser();
    if (active && active->CanGoBack()) {
        active->GoBack();
    }
}

void NaptureBrowserClient::GoForward() {
    CefRefPtr<CefBrowser> active = GetActiveTabBrowser();
    if (active && active->CanGoForward()) {
        active->GoForward();
    }
}

void NaptureBrowserClient::Reload() {
    CefRefPtr<CefBrowser> active = GetActiveTabBrowser();
    if (active) {
        active->Reload();
    }
}

void NaptureBrowserClient::ResizeView(int x, int y, int width, int height) {
    view_bounds_.x = x;
    view_bounds_.y = y;
    view_bounds_.width = width;
    view_bounds_.height = height;
    UpdateTabBounds();
}

void NaptureBrowserClient::OnWindowBoundsChanged(const CefRect& bounds) {
    // The UI owns the top chrome height and sends it with resizeViewContents.
    // Keep the content width/height in sync when the native window is resized.
    view_bounds_.width = std::max(0, bounds.width - view_bounds_.x);
    view_bounds_.height = std::max(0, bounds.height - view_bounds_.y);
    UpdateTabBounds();
}

void NaptureBrowserClient::UpdateTabBounds() {
    const CefRect bounds(
        view_bounds_.x, view_bounds_.y, view_bounds_.width, view_bounds_.height);
    for (auto& entry : tab_overlays_) {
        entry.second->SetBounds(bounds);
    }
}

void NaptureBrowserClient::DestroyTabOverlay(const std::string& tab_id) {
    auto it = tab_overlays_.find(tab_id);
    if (it != tab_overlays_.end()) {
        it->second->Destroy();
        tab_overlays_.erase(it);
    }
}

CefRefPtr<CefBrowser> NaptureBrowserClient::GetActiveTabBrowser() {
    if (active_tab_id_.empty()) return nullptr;
    auto it = tab_browsers_.find(active_tab_id_);
    if (it != tab_browsers_.end()) {
        return it->second;
    }
    return nullptr;
}

void NaptureBrowserClient::SendToUI(const std::string& event_name, const std::string& json_payload) {
    if (ui_browser_ && ui_browser_->GetMainFrame()) {
        std::stringstream js;
        js << "if (window.__naptureNativeEmit) { window.__naptureNativeEmit('" << event_name << "', " << json_payload << "); }";
        ui_browser_->GetMainFrame()->ExecuteJavaScript(js.str(), ui_browser_->GetMainFrame()->GetURL(), 0);
    }
}
