#include "native_store.h"
#include "include/cef_parser.h"
#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <vector>

namespace {

constexpr size_t kMaxHistoryEntries = 5000;

std::string GetEnv(const char* name) {
    const char* value = std::getenv(name);
    return value ? std::string(value) : std::string();
}

std::filesystem::path NativeDataPath() {
#if defined(_WIN32)
    std::string base = GetEnv("APPDATA");
    if (base.empty()) base = GetEnv("USERPROFILE");
    return std::filesystem::path(base) / "Napture";
#elif defined(__APPLE__)
    return std::filesystem::path(GetEnv("HOME")) /
           "Library" / "Application Support" / "Napture";
#else
    std::string config = GetEnv("XDG_CONFIG_HOME");
    if (!config.empty()) {
        return std::filesystem::path(config) / "napture";
    }
    return std::filesystem::path(GetEnv("HOME")) / ".config" / "napture";
#endif
}

std::filesystem::path DataFile(const char* name) {
    return NativeDataPath() / name;
}

bool EnsureDataDirectory() {
    std::error_code error;
    std::filesystem::create_directories(NativeDataPath(), error);
    return !error;
}

CefRefPtr<CefValue> ReadJson(const char* name, CefValueType expected_type) {
    std::ifstream file(DataFile(name), std::ios::binary);
    if (file.is_open()) {
        std::stringstream buffer;
        buffer << file.rdbuf();
        CefRefPtr<CefValue> parsed = CefParseJSON(
            CefString(buffer.str()), JSON_PARSER_RFC);
        if (parsed && parsed->GetType() == expected_type) {
            return parsed;
        }
    }

    CefRefPtr<CefValue> empty = CefValue::Create();
    if (expected_type == VTYPE_DICTIONARY) {
        empty->SetDictionary(CefDictionaryValue::Create());
    } else if (expected_type == VTYPE_LIST) {
        empty->SetList(CefListValue::Create());
    }
    return empty;
}

bool WriteJson(const char* name, CefRefPtr<CefValue> value) {
    if (!EnsureDataDirectory()) return false;
    std::string json = CefWriteJSON(value, JSON_WRITER_DEFAULT).ToString();
    std::ofstream file(DataFile(name), std::ios::binary | std::ios::trunc);
    if (!file.is_open()) return false;
    file.write(json.data(), static_cast<std::streamsize>(json.size()));
    return file.good();
}

double NowMilliseconds() {
    return static_cast<double>(
        std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch())
            .count());
}

bool IsInternalUrl(const std::string& url) {
    return url.empty() || url == "about:blank" ||
           url.rfind("napture://", 0) == 0 ||
           url.rfind("ne://", 0) == 0;
}

} // namespace

std::string GetNativeDataDirectory() {
    return NativeDataPath().string();
}

CefRefPtr<CefDictionaryValue> LoadStoredSettings() {
    CefRefPtr<CefValue> value = ReadJson("settings.json", VTYPE_DICTIONARY);
    return value ? value->GetDictionary() : CefDictionaryValue::Create();
}

bool SaveStoredSettings(CefRefPtr<CefDictionaryValue> settings) {
    CefRefPtr<CefValue> value = CefValue::Create();
    value->SetDictionary(settings ? settings : CefDictionaryValue::Create());
    return WriteJson("settings.json", value);
}

CefRefPtr<CefListValue> LoadStoredHistory() {
    CefRefPtr<CefValue> value = ReadJson("history.json", VTYPE_LIST);
    return value ? value->GetList() : CefListValue::Create();
}

bool SaveStoredHistory(CefRefPtr<CefListValue> history) {
    CefRefPtr<CefValue> value = CefValue::Create();
    value->SetList(history ? history : CefListValue::Create());
    return WriteJson("history.json", value);
}

CefRefPtr<CefListValue> LoadStoredDownloads() {
    CefRefPtr<CefValue> value = ReadJson("downloads.json", VTYPE_LIST);
    return value ? value->GetList() : CefListValue::Create();
}

bool SaveStoredDownloads(CefRefPtr<CefListValue> downloads) {
    CefRefPtr<CefValue> value = CefValue::Create();
    value->SetList(downloads ? downloads : CefListValue::Create());
    return WriteJson("downloads.json", value);
}

std::string GetDefaultDownloadsDirectory() {
#if defined(_WIN32)
    std::string home = GetEnv("USERPROFILE");
#else
    std::string home = GetEnv("HOME");
#endif
    if (home.empty()) return GetNativeDataDirectory();
    return (std::filesystem::path(home) / "Downloads").string();
}

void RecordHistoryVisit(const std::string& url, const std::string& title) {
    if (IsInternalUrl(url)) return;

    CefRefPtr<CefListValue> history = LoadStoredHistory();
    if (!history) history = CefListValue::Create();

    const double now = NowMilliseconds();
    int max_id = 0;
    size_t existing = history->GetSize();

    for (size_t i = 0; i < history->GetSize(); ++i) {
        CefRefPtr<CefDictionaryValue> entry = history->GetDictionary(i);
        if (!entry) continue;
        max_id = std::max(max_id, entry->GetInt("id"));
        if (entry->GetString("url").ToString() == url) {
            existing = i;
        }
    }

    if (existing < history->GetSize()) {
        CefRefPtr<CefDictionaryValue> entry = history->GetDictionary(existing);
        entry->SetInt("visit_count", entry->GetInt("visit_count") + 1);
        entry->SetDouble("last_visited_timestamp", now);
        if (!title.empty()) entry->SetString("title", title);
    } else {
        CefRefPtr<CefDictionaryValue> entry = CefDictionaryValue::Create();
        entry->SetInt("id", max_id + 1);
        entry->SetString("url", url);
        entry->SetString("title", title);
        entry->SetString("favicon_url", "");
        entry->SetInt("visit_count", 1);
        entry->SetDouble("last_visited_timestamp", now);
        history->SetDictionary(history->GetSize(), entry);
    }

    while (history->GetSize() > kMaxHistoryEntries) {
        history->Remove(0);
    }
    SaveStoredHistory(history);
}

void UpdateHistoryTitle(const std::string& url, const std::string& title) {
    if (IsInternalUrl(url) || title.empty()) return;

    CefRefPtr<CefListValue> history = LoadStoredHistory();
    bool changed = false;
    for (size_t i = 0; i < history->GetSize(); ++i) {
        CefRefPtr<CefDictionaryValue> entry = history->GetDictionary(i);
        if (entry && entry->GetString("url").ToString() == url) {
            entry->SetString("title", title);
            changed = true;
            break;
        }
    }
    if (changed) SaveStoredHistory(history);
}
