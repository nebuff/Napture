#ifndef NAPTURE_NATIVE_STORE_H_
#define NAPTURE_NATIVE_STORE_H_

#include "include/cef_values.h"
#include <string>

// Persistent data lives outside the application bundle so it survives updates
// and remains writable when the app itself is installed read-only.
std::string GetNativeDataDirectory();

CefRefPtr<CefDictionaryValue> LoadStoredSettings();
bool SaveStoredSettings(CefRefPtr<CefDictionaryValue> settings);

CefRefPtr<CefListValue> LoadStoredHistory();
bool SaveStoredHistory(CefRefPtr<CefListValue> history);
void RecordHistoryVisit(const std::string& url, const std::string& title);
void UpdateHistoryTitle(const std::string& url, const std::string& title);

CefRefPtr<CefListValue> LoadStoredDownloads();
bool SaveStoredDownloads(CefRefPtr<CefListValue> downloads);
std::string GetDefaultDownloadsDirectory();

#endif // NAPTURE_NATIVE_STORE_H_
