# Translation status

English (`en-US`) is the source of truth with 657 strings. Every other locale in
`napture/i18n.js` is compared against it, so a new language appears here as soon as it is
added.

## Coverage

| Language | Code | Translated | Completeness | Identical to English |
| --- | --- | --- | --- | --- |
| English (United States) | `en-US` | 657/657 | 100.0% | — |
| English (Canadian) | `en-CA` | 190/657 | 28.9% | 140 |
| Cute Engwish | `cute` | 190/657 | 28.9% | 5 |

## English (Canadian) — `en-CA`

467 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `napture_logo` | Napture Logo | `napture/main.js:5926`<br>`napture/protocol-handler.js:1242`<br>`napture/renderer/renderer.js:2968` |
| `napture_browser` | Napture Browser | `napture/main.js:5928` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4054` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main.js:442`<br>`napture/main.js:1380`<br>`napture/renderer/renderer.js:2103`<br>`napture/renderer/renderer.js:2414`<br>`napture/renderer/renderer.js:4034`<br>`napture/renderer/renderer.js:4040` |
| `current` | Current | `napture/main.js:428`<br>`napture/renderer/renderer.js:2402`<br>`napture/renderer/renderer.js:4044` |
| `assigned` | Assigned | `napture/main.js:427`<br>`napture/renderer/renderer.js:2400` |
| `item` | Item | `napture/main.js:1285` |
| `tab` | Tab | `napture/renderer/renderer.js:2695`<br>`napture/renderer/renderer.js:8727` |
| `link` | Link | `napture/renderer/renderer.js:7336`<br>`napture/renderer/renderer.js:8023` |
| `tools` | Tools | `napture/renderer/renderer.js:7361`<br>`napture/renderer/renderer.js:7362` |
| `extension` | Extension | `napture/renderer/renderer.js:7314` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1068`<br>`napture/renderer/bookmarks.js:1266`<br>`napture/renderer/renderer.js:6517`<br>`napture/renderer/renderer.js:7289`<br>`napture/renderer/renderer.js:8015` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:2947` |
| `back` | Back | `napture/main.js:1498`<br>`napture/renderer/renderer.js:6511`<br>`napture/renderer/renderer.js:7994` |
| `forward` | Forward | `napture/main.js:1508`<br>`napture/renderer/renderer.js:6512`<br>`napture/renderer/renderer.js:8001` |
| `reload` | Reload | `napture/main.js:1518`<br>`napture/renderer/renderer.js:6513`<br>`napture/renderer/renderer.js:8008` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:5698`<br>`napture/main.js:5702` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main.js:348`<br>`napture/renderer/omnibar-popup.js:169`<br>`napture/renderer/omnibar-popup.js:171` |
| `show_all_history` | Show all history | `napture/main.js:404`<br>`napture/renderer/omnibar-popup.js:251`<br>`napture/renderer/omnibar-popup.js:253` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:7946` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:5950` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6362` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6378` |
| `a_device` | A device | `napture/renderer/renderer.js:6362` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2328`<br>`napture/renderer/renderer.js:2700` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2327` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2699` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2702` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6342` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1253`<br>`napture/renderer/renderer.js:1255` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8601` |
| `live_video` | Live Video | — |
| `artwork` | Artwork | — |
| `back_to_tab` | Back to tab | — |
| `minimize_video` | Minimize video | — |
| `expand_video` | Expand video | — |
| `previous_track` | Previous | — |
| `play_pause` | Play/Pause | — |
| `next_track` | Next | — |
| `volume_mute` | Volume / Mute | — |
| `volume_mute_tip` | Volume / Mute (Scroll wheel to adjust volume) | — |
| `play` | Play | `napture/renderer/renderer.js:6074`<br>`napture/renderer/renderer.js:6075`<br>`napture/renderer/renderer.js:6198`<br>`napture/renderer/renderer.js:6199` |
| `pause` | Pause | `napture/renderer/renderer.js:4458`<br>`napture/renderer/renderer.js:6074`<br>`napture/renderer/renderer.js:6075`<br>`napture/renderer/renderer.js:6198`<br>`napture/renderer/renderer.js:6199` |
| `resume` | Resume | `napture/renderer/renderer.js:4458` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5725` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5724` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5729`<br>`napture/renderer/renderer.js:5733`<br>`napture/renderer/renderer.js:5737` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5728`<br>`napture/renderer/renderer.js:5732`<br>`napture/renderer/renderer.js:5736` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8561`<br>`napture/renderer/renderer.js:8604` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8563` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8565`<br>`napture/renderer/renderer.js:8740` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8566` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8707` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:2995` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:2998` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3001` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3004` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3007` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:6811`<br>`napture/renderer/renderer.js:6850` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:6832` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:6833` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:6812`<br>`napture/renderer/renderer.js:6851` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6519`<br>`napture/renderer/renderer.js:6873` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6520`<br>`napture/renderer/renderer.js:6875` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6521` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6514`<br>`napture/renderer/renderer.js:7986` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7488` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7450` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7453` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7112` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7189` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:7908` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8058` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6511` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6512` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6513` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6514` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6515` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6516` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6517` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6518` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6519` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6520` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6521` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6480` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:1408` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:1438` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:1442` |
| `copy_link_address` | Copy link address | `napture/main.js:1446` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:1462` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:1466` |
| `save_image_as` | Save image as... | `napture/main.js:1470` |
| `copy_image_address` | Copy image address | `napture/main.js:1482` |
| `save_as` | Save as... | `napture/main.js:1528` |
| `print` | Print... | `napture/main.js:1540` |
| `view_page_source` | View page source | `napture/main.js:1554` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:997` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:998` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:999`<br>`napture/renderer/bookmarks.js:1011` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1000`<br>`napture/renderer/bookmarks.js:1014` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1003`<br>`napture/renderer/bookmarks.js:1606`<br>`napture/renderer/bookmarks.js:1789`<br>`napture/renderer/bookmarks.js:1884` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1004` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1009` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1013` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1032` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1032` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1038` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1038` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1045` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1046` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1049` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1065`<br>`napture/renderer/bookmarks.js:1234` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1071`<br>`napture/renderer/bookmarks.js:1277` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1089` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:803` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:96`<br>`napture/renderer/bookmarks.js:821`<br>`napture/renderer/bookmarks.js:823` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1319` |
| `import_what_label` | What to import | `napture/settings-ui.js:2044` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2045` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2048` |
| `data_history` | History | `napture/settings-ui.js:2049` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2050` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2056` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2058` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2062` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2063` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2065` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2069` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2070` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2072` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2076` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2077` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2079` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2083` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2084` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2086` |
| `search_engine_google` | Google | `napture/settings-ui.js:2101` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2102` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2103` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2104` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2105` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2142` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2143` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2146` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2147` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2148` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2190` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2191` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2194` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2195` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2196` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2225` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2226` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2230` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2244` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2305` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2306` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2312` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2313` |
| `test_all` | Test All | `napture/settings-ui.js:2350` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2358` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2359` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2371` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2374` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2375` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2376` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2394` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2429` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2444` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2457` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2458` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2474` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2484` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2485` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2486` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2487` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2488` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2489` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2490` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2305` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2520` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2503` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2504` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2505` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2506` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2507` |
| `inspect_element` | Inspect Element | `napture/main.js:1568` |
| `menu_edit` | Edit | `napture/main.js:9882` |
| `menu_view` | View | `napture/main.js:9896` |
| `menu_window` | Window | `napture/main.js:9910` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main.js:451`<br>`napture/renderer/bookmarks.js:1030`<br>`napture/renderer/renderer.js:2426`<br>`napture/renderer/renderer.js:4050` |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:5755` |
| `save_page_as` | Save Page As… | — |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:36` |
| `loading_downloads` | Loading downloads... | `napture/renderer/omnibar-popup.js:164` |
| `loading_history` | Loading history... | `napture/renderer/omnibar-popup.js:246` |
| `updater_preparing_title` | Preparing update | — |
| `updater_preparing_sub` | Getting the update package ready... | — |
| `updater_starting` | Starting... | — |
| `updater_estimating` | Estimating time... | — |
| `updater_almost_done` | Almost done | — |
| `updater_seconds_left` | ~{seconds}s left | — |
| `updater_minutes_left` | ~{minutes}m {seconds}s left | — |
| `updater_download_complete` | Download complete | — |
| `updater_resuming` | Resuming update | — |
| `updater_downloading` | Downloading update | — |
| `updater_applying` | Applying the new version of Napture... | — |
| `updater_resuming_from` | Resuming from {size} already downloaded. | — |
| `updater_downloading_package` | Downloading the Napture update package... | — |
| `updater_finishing_up_ellipsis` | Finishing up... | — |
| `updater_applying_update` | Applying the update... | — |
| `updater_restarting` | Restarting Napture | — |
| `updater_installing` | Installing update | — |
| `updater_finishing_up` | Finishing up | — |
| `updater_please_wait` | Please wait... | — |
| `updater_failed` | Update failed | — |
| `updater_error` | An error occurred during the update. | — |
| `updater_stopped` | Update stopped | — |
| `updater_closing_shortly` | Closing shortly... | — |
| `updater_cancelled` | Update cancelled | — |
| `updater_cancelled_sub` | Nothing was changed. Your download will resume when you try again. | — |
| `updater_closing` | Closing... | — |
| `updater_cancelling` | Cancelling... | — |
| `color_picker_canvas_label` | Page screenshot. Click to sample a color. | — |
| `color_picker_title` | Pick a color off this page | — |
| `color_picker_esc` | Esc to cancel | — |
| `color_picker_hint` | Click anywhere on the page to sample its color. | — |
| `color_picker_include_subdomains` | Include subdomains | — |
| `use_color` | Use color | — |
| `color_picker_image_error` | The page image could not be loaded. Press Esc and try again. | — |
| `color_picker_adjust` | Click again to adjust the sample, or use this color. | — |
| `container_limit` | Napture supports up to {count} containers. | `napture/containers.js:157` |
| `container_needs_name` | A container needs a name. | `napture/containers.js:161` |
| `container_name_exists` | A container named "{name}" already exists. | `napture/containers.js:163`<br>`napture/containers.js:189` |
| `container_default_readonly` | The default container cannot be edited. | `napture/containers.js:178` |
| `container_default_delete` | The default container cannot be deleted. | `napture/containers.js:224` |
| `container_not_found` | Container not found. | `napture/containers.js:182`<br>`napture/containers.js:227` |
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1509` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:64` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:162` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:165` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:167` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:336` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:347` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:320` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:747` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:688` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:697` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:705` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:715` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:722` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:735` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:794` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:785` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:786` |
| `view_by_date` | By date | `napture/downloads-ui.js:757`<br>`napture/history-ui.js:780` |
| `view_by_group` | By group | `napture/history-ui.js:781` |
| `view_by_type` | By type | `napture/downloads-ui.js:758` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:765`<br>`napture/history-ui.js:788` |
| `download` | Download | `napture/main.js:305`<br>`napture/renderer/omnibar-popup.js:208`<br>`napture/renderer/renderer.js:8146` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8156` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8156` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8153` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8182` |
| `copy_download_link` | Copy download link | — |
| `cancel_download` | Cancel download | — |
| `remove_from_list` | Remove from list | — |
| `open_in_browser` | Open in browser | — |
| `copy_url` | Copy URL | — |
| `remove_from_history` | Remove from history | — |
| `url_copied` | URL copied to clipboard. | — |
| `history_entry_removed` | Entry removed from history. | — |
| `history_entries_deleted` | {count} entries deleted. | — |
| `clearing` | Clearing... | — |
| `browsing_data_cleared` | Browsing data cleared. | — |
| `download_url_copied` | Download URL copied to clipboard | — |
| `download_cancelled` | Download cancelled | — |
| `download_removed` | Download removed from list | — |
| `downloads_removed` | {count} downloads removed. | — |
| `opened_file_in_folder` | Opened file in folder | — |
| `opened_downloads_folder` | Opened downloads folder | — |
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4398` |
| `unknown_size` | Unknown size | `napture/main.js:9172`<br>`napture/main.js:10241` |
| `select_download_location` | Select Download Location | `napture/main.js:7595` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main.js:9262` |
| `download_failed` | The download failed. | `napture/main.js:9247` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4619` |
| `status_done` | Done | `napture/main.js:306`<br>`napture/renderer/omnibar-popup.js:209` |
| `status_downloading` | Downloading | `napture/main.js:310`<br>`napture/renderer/omnibar-popup.js:213` |
| `status_downloading_dots` | Downloading... | `napture/main.js:10271`<br>`napture/renderer/renderer.js:4394`<br>`napture/renderer/renderer.js:4560`<br>`napture/renderer/renderer.js:5931`<br>`napture/renderer/renderer.js:8151` |
| `status_failed` | Failed | `napture/main.js:308`<br>`napture/main.js:9197`<br>`napture/main.js:9246`<br>`napture/renderer/omnibar-popup.js:211` |
| `status_cancelled` | Cancelled | `napture/main.js:312`<br>`napture/main.js:9003`<br>`napture/main.js:9020`<br>`napture/main.js:9239`<br>`napture/main.js:10326`<br>`napture/renderer/omnibar-popup.js:215` |
| `status_paused` | Paused | `napture/main.js:8968`<br>`napture/main.js:10294`<br>`napture/renderer/renderer.js:4393` |
| `status_resuming` | Resuming... | `napture/main.js:8983` |
| `status_interrupted` | Interrupted | `napture/main.js:10331` |
| `status_just_now` | Just now | `napture/main.js:9218`<br>`napture/main.js:10313` |
| `status_starting` | Starting… | `napture/main.js:9173` |
| `status_calculating` | Calculating... | `napture/main.js:8898` |
| `status_finishing` | Finishing... | `napture/main.js:8901` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:8903` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:8904` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:8905` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main.js:9165` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main.js:9198`<br>`napture/main.js:9201` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main.js:9202` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4618` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2233` |
| `media_file` | Media file | `napture/renderer/renderer.js:4625` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4626` |
| `media_download_audio` | Audio (MP3) | — |
| `media_download_audio_bitrate` | Audio (MP3 {bitrate} kbps) | — |
| `media_download_video` | Video (MP4) | — |
| `media_download_video_height` | Video (MP4 {height}p) | — |
| `download_media` | Download Media | — |
| `media_audio` | Audio | — |
| `media_video` | Video | — |
| `media_mp3` | MP3 | — |
| `media_mp4` | MP4 | — |
| `media_audio_128` | 128 kbps — smallest file | — |
| `media_audio_192` | 192 kbps — balanced | — |
| `media_audio_320` | 320 kbps — best quality | — |
| `media_video_360` | 360p — smallest file | — |
| `media_video_480` | 480p | — |
| `media_video_720` | 720p — HD | — |
| `media_video_1080` | 1080p — Full HD | — |
| `media_video_1440` | 1440p — 2K, large file | — |
| `media_video_2160` | 2160p — 4K, largest file | — |
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:758` |
| `history_updated` | History updated. | `napture/history-ui.js:816` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:5129` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5130` |
| `history_older` | Older | `napture/renderer/renderer.js:5131` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8275` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8284` |
| `no_recent_downloads` | No recent downloads | `napture/main.js:301`<br>`napture/renderer/omnibar-popup.js:197`<br>`napture/renderer/renderer.js:4423`<br>`napture/renderer/renderer.js:8137` |
| `no_recent_history` | No recent history | `napture/main.js:357`<br>`napture/renderer/omnibar-popup.js:299` |
| `history_item` | History Item | `napture/main.js:361`<br>`napture/renderer/omnibar-popup.js:310` |
| `clear_recent_history` | Clear recent history | `napture/main.js:414`<br>`napture/renderer/omnibar-popup.js:258` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:804`<br>`napture/history-ui.js:826` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:808`<br>`napture/history-ui.js:830` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:812`<br>`napture/history-ui.js:834` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:816`<br>`napture/history-ui.js:838` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main.js:7884` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main.js:7887` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main.js:7888` |
| `filter_json_files` | JSON Files (*.json) | `napture/main.js:7889` |
| `filter_all_files` | All Files (*.*) | `napture/main.js:7890` |
| `file_does_not_exist` | File does not exist | `napture/main.js:7900` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main.js:7921` |
| `import_completed` | Import Completed | `napture/main.js:7930`<br>`napture/main.js:8477` |
| `import_finished` | Import Finished | `napture/main.js:8477` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main.js:7931` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main.js:8470` |
| `import_count_history` | {count} history items | `napture/main.js:8471` |
| `import_count_cookies` | {count} cookies | `napture/main.js:8472` |
| `import_summary` | Successfully imported {items}! | `napture/main.js:8474` |
| `import_no_data` | No matching data found to import. | `napture/main.js:8475` |
| `update_dialog_title` | Napture update | `napture/main.js:10813` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main.js:10814` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main.js:10815` |
| `copy_command` | Copy command | `napture/main.js:10816` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:5934` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:5937` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:5946` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:5955` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2917` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1407` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1423` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1430` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1437` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1437` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1437` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1442` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1444` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1447` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1447` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1247` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1255` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:5929` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:5932` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:5937` |
| `about_architecture` | Architecture | `napture/main.js:5941` |
| `about_platform` | Platform | `napture/main.js:5945` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:5949` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:5950` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:5600`<br>`napture/main.js:5796` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1270` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1375` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:5694`<br>`napture/protocol-handler.js:1378` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:5717`<br>`napture/protocol-handler.js:1386` |
| `shortcuts_category_view` | View Controls | `napture/main.js:5748` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:5697`<br>`napture/protocol-handler.js:1380` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:5705` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:5709`<br>`napture/protocol-handler.js:1382` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:5724`<br>`napture/protocol-handler.js:1389` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:5728`<br>`napture/protocol-handler.js:1390` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:5732`<br>`napture/protocol-handler.js:1391` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:5736` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:5740` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:5751` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:451`<br>`napture/protocol-handler.js:458` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:461`<br>`napture/protocol-handler.js:468` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:462` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:469` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:471` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:472` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:474` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:475` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:477` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:478` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:480` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:481` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:483` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:484` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:486` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:487` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:489` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:608`<br>`napture/protocol-handler.js:737` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:609` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:610`<br>`napture/protocol-handler.js:738` |
| `error_site_unreachable` | Site Unreachable | `napture/protocol-handler.js:644`<br>`napture/protocol-handler.js:733` |
| `error_ne_unreachable_desc` | Napture was unable to resolve this domain across the authoritative Neweb (ne://) DNS cluster. | `napture/protocol-handler.js:734` |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:919` |

## Cute Engwish — `cute`

467 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `napture_logo` | Napture Logo | `napture/main.js:5926`<br>`napture/protocol-handler.js:1242`<br>`napture/renderer/renderer.js:2968` |
| `napture_browser` | Napture Browser | `napture/main.js:5928` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4054` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main.js:442`<br>`napture/main.js:1380`<br>`napture/renderer/renderer.js:2103`<br>`napture/renderer/renderer.js:2414`<br>`napture/renderer/renderer.js:4034`<br>`napture/renderer/renderer.js:4040` |
| `current` | Current | `napture/main.js:428`<br>`napture/renderer/renderer.js:2402`<br>`napture/renderer/renderer.js:4044` |
| `assigned` | Assigned | `napture/main.js:427`<br>`napture/renderer/renderer.js:2400` |
| `item` | Item | `napture/main.js:1285` |
| `tab` | Tab | `napture/renderer/renderer.js:2695`<br>`napture/renderer/renderer.js:8727` |
| `link` | Link | `napture/renderer/renderer.js:7336`<br>`napture/renderer/renderer.js:8023` |
| `tools` | Tools | `napture/renderer/renderer.js:7361`<br>`napture/renderer/renderer.js:7362` |
| `extension` | Extension | `napture/renderer/renderer.js:7314` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1068`<br>`napture/renderer/bookmarks.js:1266`<br>`napture/renderer/renderer.js:6517`<br>`napture/renderer/renderer.js:7289`<br>`napture/renderer/renderer.js:8015` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:2947` |
| `back` | Back | `napture/main.js:1498`<br>`napture/renderer/renderer.js:6511`<br>`napture/renderer/renderer.js:7994` |
| `forward` | Forward | `napture/main.js:1508`<br>`napture/renderer/renderer.js:6512`<br>`napture/renderer/renderer.js:8001` |
| `reload` | Reload | `napture/main.js:1518`<br>`napture/renderer/renderer.js:6513`<br>`napture/renderer/renderer.js:8008` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:5698`<br>`napture/main.js:5702` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main.js:348`<br>`napture/renderer/omnibar-popup.js:169`<br>`napture/renderer/omnibar-popup.js:171` |
| `show_all_history` | Show all history | `napture/main.js:404`<br>`napture/renderer/omnibar-popup.js:251`<br>`napture/renderer/omnibar-popup.js:253` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:7946` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:5950` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6362` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6378` |
| `a_device` | A device | `napture/renderer/renderer.js:6362` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2328`<br>`napture/renderer/renderer.js:2700` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2327` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2699` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2702` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6342` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1253`<br>`napture/renderer/renderer.js:1255` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8601` |
| `live_video` | Live Video | — |
| `artwork` | Artwork | — |
| `back_to_tab` | Back to tab | — |
| `minimize_video` | Minimize video | — |
| `expand_video` | Expand video | — |
| `previous_track` | Previous | — |
| `play_pause` | Play/Pause | — |
| `next_track` | Next | — |
| `volume_mute` | Volume / Mute | — |
| `volume_mute_tip` | Volume / Mute (Scroll wheel to adjust volume) | — |
| `play` | Play | `napture/renderer/renderer.js:6074`<br>`napture/renderer/renderer.js:6075`<br>`napture/renderer/renderer.js:6198`<br>`napture/renderer/renderer.js:6199` |
| `pause` | Pause | `napture/renderer/renderer.js:4458`<br>`napture/renderer/renderer.js:6074`<br>`napture/renderer/renderer.js:6075`<br>`napture/renderer/renderer.js:6198`<br>`napture/renderer/renderer.js:6199` |
| `resume` | Resume | `napture/renderer/renderer.js:4458` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5725` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5724` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5729`<br>`napture/renderer/renderer.js:5733`<br>`napture/renderer/renderer.js:5737` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5728`<br>`napture/renderer/renderer.js:5732`<br>`napture/renderer/renderer.js:5736` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8561`<br>`napture/renderer/renderer.js:8604` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8563` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8565`<br>`napture/renderer/renderer.js:8740` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8566` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8707` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:2995` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:2998` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3001` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3004` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3007` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:6811`<br>`napture/renderer/renderer.js:6850` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:6832` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:6833` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:6812`<br>`napture/renderer/renderer.js:6851` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6519`<br>`napture/renderer/renderer.js:6873` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6520`<br>`napture/renderer/renderer.js:6875` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6521` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6514`<br>`napture/renderer/renderer.js:7986` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7488` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7450` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7453` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7112` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7189` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:7908` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8058` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6511` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6512` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6513` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6514` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6515` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6516` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6517` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6518` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6519` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6520` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6521` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6480` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:1408` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:1438` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:1442` |
| `copy_link_address` | Copy link address | `napture/main.js:1446` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:1462` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:1466` |
| `save_image_as` | Save image as... | `napture/main.js:1470` |
| `copy_image_address` | Copy image address | `napture/main.js:1482` |
| `save_as` | Save as... | `napture/main.js:1528` |
| `print` | Print... | `napture/main.js:1540` |
| `view_page_source` | View page source | `napture/main.js:1554` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:997` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:998` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:999`<br>`napture/renderer/bookmarks.js:1011` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1000`<br>`napture/renderer/bookmarks.js:1014` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1003`<br>`napture/renderer/bookmarks.js:1606`<br>`napture/renderer/bookmarks.js:1789`<br>`napture/renderer/bookmarks.js:1884` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1004` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1009` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1013` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1032` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1032` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1038` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1038` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1045` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1046` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1049` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1065`<br>`napture/renderer/bookmarks.js:1234` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1071`<br>`napture/renderer/bookmarks.js:1277` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1089` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:803` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:96`<br>`napture/renderer/bookmarks.js:821`<br>`napture/renderer/bookmarks.js:823` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1319` |
| `import_what_label` | What to import | `napture/settings-ui.js:2044` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2045` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2048` |
| `data_history` | History | `napture/settings-ui.js:2049` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2050` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2056` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2058` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2062` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2063` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2065` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2069` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2070` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2072` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2076` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2077` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2079` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2083` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2084` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2086` |
| `search_engine_google` | Google | `napture/settings-ui.js:2101` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2102` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2103` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2104` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2105` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2142` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2143` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2146` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2147` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2148` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2190` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2191` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2194` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2195` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2196` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2225` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2226` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2230` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2244` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2305` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2306` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2312` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2313` |
| `test_all` | Test All | `napture/settings-ui.js:2350` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2358` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2359` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2371` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2374` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2375` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2376` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2394` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2429` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2444` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2457` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2458` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2474` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2484` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2485` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2486` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2487` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2488` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2489` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2490` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2305` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2520` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2503` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2504` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2505` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2506` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2507` |
| `inspect_element` | Inspect Element | `napture/main.js:1568` |
| `menu_edit` | Edit | `napture/main.js:9882` |
| `menu_view` | View | `napture/main.js:9896` |
| `menu_window` | Window | `napture/main.js:9910` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main.js:451`<br>`napture/renderer/bookmarks.js:1030`<br>`napture/renderer/renderer.js:2426`<br>`napture/renderer/renderer.js:4050` |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:5755` |
| `save_page_as` | Save Page As… | — |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:36` |
| `loading_downloads` | Loading downloads... | `napture/renderer/omnibar-popup.js:164` |
| `loading_history` | Loading history... | `napture/renderer/omnibar-popup.js:246` |
| `updater_preparing_title` | Preparing update | — |
| `updater_preparing_sub` | Getting the update package ready... | — |
| `updater_starting` | Starting... | — |
| `updater_estimating` | Estimating time... | — |
| `updater_almost_done` | Almost done | — |
| `updater_seconds_left` | ~{seconds}s left | — |
| `updater_minutes_left` | ~{minutes}m {seconds}s left | — |
| `updater_download_complete` | Download complete | — |
| `updater_resuming` | Resuming update | — |
| `updater_downloading` | Downloading update | — |
| `updater_applying` | Applying the new version of Napture... | — |
| `updater_resuming_from` | Resuming from {size} already downloaded. | — |
| `updater_downloading_package` | Downloading the Napture update package... | — |
| `updater_finishing_up_ellipsis` | Finishing up... | — |
| `updater_applying_update` | Applying the update... | — |
| `updater_restarting` | Restarting Napture | — |
| `updater_installing` | Installing update | — |
| `updater_finishing_up` | Finishing up | — |
| `updater_please_wait` | Please wait... | — |
| `updater_failed` | Update failed | — |
| `updater_error` | An error occurred during the update. | — |
| `updater_stopped` | Update stopped | — |
| `updater_closing_shortly` | Closing shortly... | — |
| `updater_cancelled` | Update cancelled | — |
| `updater_cancelled_sub` | Nothing was changed. Your download will resume when you try again. | — |
| `updater_closing` | Closing... | — |
| `updater_cancelling` | Cancelling... | — |
| `color_picker_canvas_label` | Page screenshot. Click to sample a color. | — |
| `color_picker_title` | Pick a color off this page | — |
| `color_picker_esc` | Esc to cancel | — |
| `color_picker_hint` | Click anywhere on the page to sample its color. | — |
| `color_picker_include_subdomains` | Include subdomains | — |
| `use_color` | Use color | — |
| `color_picker_image_error` | The page image could not be loaded. Press Esc and try again. | — |
| `color_picker_adjust` | Click again to adjust the sample, or use this color. | — |
| `container_limit` | Napture supports up to {count} containers. | `napture/containers.js:157` |
| `container_needs_name` | A container needs a name. | `napture/containers.js:161` |
| `container_name_exists` | A container named "{name}" already exists. | `napture/containers.js:163`<br>`napture/containers.js:189` |
| `container_default_readonly` | The default container cannot be edited. | `napture/containers.js:178` |
| `container_default_delete` | The default container cannot be deleted. | `napture/containers.js:224` |
| `container_not_found` | Container not found. | `napture/containers.js:182`<br>`napture/containers.js:227` |
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1509` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:64` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:162` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:165` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:167` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:336` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:347` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:320` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:747` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:688` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:697` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:705` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:715` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:722` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:735` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:794` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:785` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:786` |
| `view_by_date` | By date | `napture/downloads-ui.js:757`<br>`napture/history-ui.js:780` |
| `view_by_group` | By group | `napture/history-ui.js:781` |
| `view_by_type` | By type | `napture/downloads-ui.js:758` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:765`<br>`napture/history-ui.js:788` |
| `download` | Download | `napture/main.js:305`<br>`napture/renderer/omnibar-popup.js:208`<br>`napture/renderer/renderer.js:8146` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8156` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8156` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8153` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8182` |
| `copy_download_link` | Copy download link | — |
| `cancel_download` | Cancel download | — |
| `remove_from_list` | Remove from list | — |
| `open_in_browser` | Open in browser | — |
| `copy_url` | Copy URL | — |
| `remove_from_history` | Remove from history | — |
| `url_copied` | URL copied to clipboard. | — |
| `history_entry_removed` | Entry removed from history. | — |
| `history_entries_deleted` | {count} entries deleted. | — |
| `clearing` | Clearing... | — |
| `browsing_data_cleared` | Browsing data cleared. | — |
| `download_url_copied` | Download URL copied to clipboard | — |
| `download_cancelled` | Download cancelled | — |
| `download_removed` | Download removed from list | — |
| `downloads_removed` | {count} downloads removed. | — |
| `opened_file_in_folder` | Opened file in folder | — |
| `opened_downloads_folder` | Opened downloads folder | — |
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4398` |
| `unknown_size` | Unknown size | `napture/main.js:9172`<br>`napture/main.js:10241` |
| `select_download_location` | Select Download Location | `napture/main.js:7595` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main.js:9262` |
| `download_failed` | The download failed. | `napture/main.js:9247` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4619` |
| `status_done` | Done | `napture/main.js:306`<br>`napture/renderer/omnibar-popup.js:209` |
| `status_downloading` | Downloading | `napture/main.js:310`<br>`napture/renderer/omnibar-popup.js:213` |
| `status_downloading_dots` | Downloading... | `napture/main.js:10271`<br>`napture/renderer/renderer.js:4394`<br>`napture/renderer/renderer.js:4560`<br>`napture/renderer/renderer.js:5931`<br>`napture/renderer/renderer.js:8151` |
| `status_failed` | Failed | `napture/main.js:308`<br>`napture/main.js:9197`<br>`napture/main.js:9246`<br>`napture/renderer/omnibar-popup.js:211` |
| `status_cancelled` | Cancelled | `napture/main.js:312`<br>`napture/main.js:9003`<br>`napture/main.js:9020`<br>`napture/main.js:9239`<br>`napture/main.js:10326`<br>`napture/renderer/omnibar-popup.js:215` |
| `status_paused` | Paused | `napture/main.js:8968`<br>`napture/main.js:10294`<br>`napture/renderer/renderer.js:4393` |
| `status_resuming` | Resuming... | `napture/main.js:8983` |
| `status_interrupted` | Interrupted | `napture/main.js:10331` |
| `status_just_now` | Just now | `napture/main.js:9218`<br>`napture/main.js:10313` |
| `status_starting` | Starting… | `napture/main.js:9173` |
| `status_calculating` | Calculating... | `napture/main.js:8898` |
| `status_finishing` | Finishing... | `napture/main.js:8901` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:8903` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:8904` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:8905` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main.js:9165` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main.js:9198`<br>`napture/main.js:9201` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main.js:9202` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4618` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2233` |
| `media_file` | Media file | `napture/renderer/renderer.js:4625` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4626` |
| `media_download_audio` | Audio (MP3) | — |
| `media_download_audio_bitrate` | Audio (MP3 {bitrate} kbps) | — |
| `media_download_video` | Video (MP4) | — |
| `media_download_video_height` | Video (MP4 {height}p) | — |
| `download_media` | Download Media | — |
| `media_audio` | Audio | — |
| `media_video` | Video | — |
| `media_mp3` | MP3 | — |
| `media_mp4` | MP4 | — |
| `media_audio_128` | 128 kbps — smallest file | — |
| `media_audio_192` | 192 kbps — balanced | — |
| `media_audio_320` | 320 kbps — best quality | — |
| `media_video_360` | 360p — smallest file | — |
| `media_video_480` | 480p | — |
| `media_video_720` | 720p — HD | — |
| `media_video_1080` | 1080p — Full HD | — |
| `media_video_1440` | 1440p — 2K, large file | — |
| `media_video_2160` | 2160p — 4K, largest file | — |
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:758` |
| `history_updated` | History updated. | `napture/history-ui.js:816` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:5129` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5130` |
| `history_older` | Older | `napture/renderer/renderer.js:5131` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8275` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8284` |
| `no_recent_downloads` | No recent downloads | `napture/main.js:301`<br>`napture/renderer/omnibar-popup.js:197`<br>`napture/renderer/renderer.js:4423`<br>`napture/renderer/renderer.js:8137` |
| `no_recent_history` | No recent history | `napture/main.js:357`<br>`napture/renderer/omnibar-popup.js:299` |
| `history_item` | History Item | `napture/main.js:361`<br>`napture/renderer/omnibar-popup.js:310` |
| `clear_recent_history` | Clear recent history | `napture/main.js:414`<br>`napture/renderer/omnibar-popup.js:258` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:804`<br>`napture/history-ui.js:826` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:808`<br>`napture/history-ui.js:830` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:812`<br>`napture/history-ui.js:834` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:816`<br>`napture/history-ui.js:838` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main.js:7884` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main.js:7887` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main.js:7888` |
| `filter_json_files` | JSON Files (*.json) | `napture/main.js:7889` |
| `filter_all_files` | All Files (*.*) | `napture/main.js:7890` |
| `file_does_not_exist` | File does not exist | `napture/main.js:7900` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main.js:7921` |
| `import_completed` | Import Completed | `napture/main.js:7930`<br>`napture/main.js:8477` |
| `import_finished` | Import Finished | `napture/main.js:8477` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main.js:7931` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main.js:8470` |
| `import_count_history` | {count} history items | `napture/main.js:8471` |
| `import_count_cookies` | {count} cookies | `napture/main.js:8472` |
| `import_summary` | Successfully imported {items}! | `napture/main.js:8474` |
| `import_no_data` | No matching data found to import. | `napture/main.js:8475` |
| `update_dialog_title` | Napture update | `napture/main.js:10813` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main.js:10814` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main.js:10815` |
| `copy_command` | Copy command | `napture/main.js:10816` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:5934` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:5937` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:5946` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:5955` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2917` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1407` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1423` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1430` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1437` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1437` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1437` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1442` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1444` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1447` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1447` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1247` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1255` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:5929` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:5932` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:5937` |
| `about_architecture` | Architecture | `napture/main.js:5941` |
| `about_platform` | Platform | `napture/main.js:5945` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:5949` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:5950` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:5600`<br>`napture/main.js:5796` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1270` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1375` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:5694`<br>`napture/protocol-handler.js:1378` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:5717`<br>`napture/protocol-handler.js:1386` |
| `shortcuts_category_view` | View Controls | `napture/main.js:5748` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:5697`<br>`napture/protocol-handler.js:1380` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:5705` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:5709`<br>`napture/protocol-handler.js:1382` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:5724`<br>`napture/protocol-handler.js:1389` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:5728`<br>`napture/protocol-handler.js:1390` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:5732`<br>`napture/protocol-handler.js:1391` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:5736` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:5740` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:5751` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:451`<br>`napture/protocol-handler.js:458` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:461`<br>`napture/protocol-handler.js:468` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:462` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:469` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:471` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:472` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:474` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:475` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:477` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:478` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:480` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:481` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:483` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:484` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:486` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:487` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:489` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:608`<br>`napture/protocol-handler.js:737` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:609` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:610`<br>`napture/protocol-handler.js:738` |
| `error_site_unreachable` | Site Unreachable | `napture/protocol-handler.js:644`<br>`napture/protocol-handler.js:733` |
| `error_ne_unreachable_desc` | Napture was unable to resolve this domain across the authoritative Neweb (ne://) DNS cluster. | `napture/protocol-handler.js:734` |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:919` |
