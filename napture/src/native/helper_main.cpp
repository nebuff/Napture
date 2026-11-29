#include "include/cef_app.h"

// Entry point for the helper bundles inside Napture.app. CEF launches these for
// the GPU, plugin and renderer processes and passes the process type in argv.
int main(int argc, char* argv[]) {
    CefMainArgs main_args(argc, argv);
    return CefExecuteProcess(main_args, nullptr, nullptr);
}
