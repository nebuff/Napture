# Translation status

English (`en-US`) is the source of truth with 706 strings. Every other locale in
`napture/i18n.js` is compared against it, so a new language appears here as soon as it is
added.

## Coverage

| Language | Code | Translated | Completeness | Identical to English |
| --- | --- | --- | --- | --- |
| English (United States) | `en-US` | 706/706 | 100.0% | — |
| English (Canadian) | `en-CA` | 190/706 | 26.9% | 140 |
| Cute Engwish | `cute` | 190/706 | 26.9% | 5 |

## English (Canadian) — `en-CA`

516 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `external_protocol_title` | Open another application? | `napture/main.js:866` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:867` |
| `external_protocol_detail` | {url} | `napture/main.js:868` |
| `external_protocol_open` | Open | `napture/main.js:862` |
| `external_protocol_cancel` | Cancel | `napture/main.js:862` |
| `napture_logo` | Napture Logo | `napture/main.js:4807`<br>`napture/protocol-handler.js:1260`<br>`napture/renderer/renderer.js:3084` |
| `napture_browser` | Napture Browser | `napture/main.js:4809` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4313` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main/overlays.js:409`<br>`napture/main.js:510`<br>`napture/renderer/renderer.js:2177`<br>`napture/renderer/renderer.js:2530`<br>`napture/renderer/renderer.js:4293`<br>`napture/renderer/renderer.js:4299` |
| `current` | Current | `napture/main/overlays.js:395`<br>`napture/renderer/renderer.js:2518`<br>`napture/renderer/renderer.js:4303` |
| `assigned` | Assigned | `napture/main/overlays.js:394`<br>`napture/renderer/renderer.js:2516` |
| `item` | Item | `napture/main/ipc/context-menu.js:68` |
| `tab` | Tab | `napture/renderer/renderer.js:2811`<br>`napture/renderer/renderer.js:9001` |
| `link` | Link | `napture/renderer/renderer.js:7600`<br>`napture/renderer/renderer.js:8297` |
| `tools` | Tools | `napture/renderer/renderer.js:7625`<br>`napture/renderer/renderer.js:7626` |
| `extension` | Extension | `napture/renderer/renderer.js:7578` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1157`<br>`napture/renderer/bookmarks.js:1355`<br>`napture/renderer/renderer.js:6781`<br>`napture/renderer/renderer.js:7553`<br>`napture/renderer/renderer.js:8289` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3063` |
| `back` | Back | `napture/main.js:722`<br>`napture/renderer/renderer.js:6775`<br>`napture/renderer/renderer.js:8268` |
| `forward` | Forward | `napture/main.js:732`<br>`napture/renderer/renderer.js:6776`<br>`napture/renderer/renderer.js:8275` |
| `reload` | Reload | `napture/main.js:742`<br>`napture/renderer/renderer.js:6777`<br>`napture/renderer/renderer.js:8282` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:4581`<br>`napture/main.js:4585` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main/overlays.js:315` |
| `show_all_history` | Show all history | `napture/main/overlays.js:371` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:8220` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6209` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6626` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6642` |
| `a_device` | A device | `napture/renderer/renderer.js:6626` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2444`<br>`napture/renderer/renderer.js:2816` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2443` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2815` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2818` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6602` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1322`<br>`napture/renderer/renderer.js:1324` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8875` |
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
| `play` | Play | `napture/renderer/renderer.js:6333`<br>`napture/renderer/renderer.js:6334`<br>`napture/renderer/renderer.js:6457`<br>`napture/renderer/renderer.js:6458` |
| `pause` | Pause | `napture/renderer/renderer.js:4717`<br>`napture/renderer/renderer.js:6333`<br>`napture/renderer/renderer.js:6334`<br>`napture/renderer/renderer.js:6457`<br>`napture/renderer/renderer.js:6458` |
| `resume` | Resume | `napture/renderer/renderer.js:4717` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5984` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5983` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5988`<br>`napture/renderer/renderer.js:5992`<br>`napture/renderer/renderer.js:5996` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5987`<br>`napture/renderer/renderer.js:5991`<br>`napture/renderer/renderer.js:5995` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8835`<br>`napture/renderer/renderer.js:8878` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8837` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8839`<br>`napture/renderer/renderer.js:9014` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8840` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8981` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3111` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3114` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3117` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3120` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3123` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7075`<br>`napture/renderer/renderer.js:7114` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7096` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7097` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7076`<br>`napture/renderer/renderer.js:7115` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6783`<br>`napture/renderer/renderer.js:7137` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6784`<br>`napture/renderer/renderer.js:7139` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6785` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6778`<br>`napture/renderer/renderer.js:8260` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7752` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7714` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7717` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7376` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7453` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:8182` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8332` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6775` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6776` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6777` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6778` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6779` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6780` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6781` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6782` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6783` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6784` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6785` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6744` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:539` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:570` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:574` |
| `copy_link_address` | Copy link address | `napture/main.js:578` |
| `copy_clean_link` | Copy clean link | `napture/main.js:590` |
| `paste_and_go` | Paste and Go | `napture/main.js:465` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:606` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:610` |
| `save_image_as` | Save image as... | `napture/main.js:614` |
| `copy_image` | Copy image | `napture/main.js:626`<br>`napture/main.js:683` |
| `copy_image_address` | Copy image address | `napture/main.js:649` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:665` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:669` |
| `copy_video_address` | Copy video address | `napture/main.js:706` |
| `save_as` | Save as... | `napture/main.js:753` |
| `print` | Print... | `napture/main.js:765` |
| `view_page_source` | View page source | `napture/main.js:779` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1086` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1087` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1088`<br>`napture/renderer/bookmarks.js:1100` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1089`<br>`napture/renderer/bookmarks.js:1103` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1092`<br>`napture/renderer/bookmarks.js:1710`<br>`napture/renderer/bookmarks.js:1895`<br>`napture/renderer/bookmarks.js:1990` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1093` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1098` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1102` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1121` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1121` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1127` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1127` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1134` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1135` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1138` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1154`<br>`napture/renderer/bookmarks.js:1323` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1160`<br>`napture/renderer/bookmarks.js:1366` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1178` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:892` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:152`<br>`napture/renderer/bookmarks.js:910`<br>`napture/renderer/bookmarks.js:912` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1408` |
| `import_what_label` | What to import | `napture/settings-ui.js:2125` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2126` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2129` |
| `data_history` | History | `napture/settings-ui.js:2130` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2131` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2137` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2139` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2143` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2144` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2146` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2150` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2151` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2153` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2157` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2158` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2160` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2164` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2165` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2167` |
| `search_engine_google` | Google | `napture/settings-ui.js:2182` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2183` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2184` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2185` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2186` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2223` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2224` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2227` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2228` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2229` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2271` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2272` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2275` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2276` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2277` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2306` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2307` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2311` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2368` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2429` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2430` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2436` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2437` |
| `test_all` | Test All | `napture/settings-ui.js:2474` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2482` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2483` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2495` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2498` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2499` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2500` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2518` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2553` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2568` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2581` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2582` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2598` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2608` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2609` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2610` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2611` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2612` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2613` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2614` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2429` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2656` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2627` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2628` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2629` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2630` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2631` |
| `inspect_element` | Inspect Element | `napture/main.js:793` |
| `menu_edit` | Edit | `napture/main.js:7118` |
| `menu_view` | View | `napture/main.js:7132` |
| `menu_window` | Window | `napture/main.js:7146` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main/overlays.js:418`<br>`napture/renderer/bookmarks.js:1119`<br>`napture/renderer/renderer.js:2542`<br>`napture/renderer/renderer.js:4309` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:4638` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `reader_mode` | Reader Mode | `napture/main/ipc/page-actions.js:172` |
| `exit_reader_mode` | Exit Reader Mode | — |
| `reader_mode_exit` | Exit reader mode | `napture/main/ipc/page-actions.js:173` |
| `reader_mode_by` | By {author} | `napture/main/ipc/page-actions.js:174` |
| `reader_mode_reading_time` | {minutes} min read | `napture/main/ipc/page-actions.js:175` |
| `reader_mode_unavailable` | Reader Mode is not available for this page. | `napture/renderer/renderer.js:2347` |
| `reader_mode_failed` | Could not open Reader Mode. | `napture/renderer/renderer.js:2346`<br>`napture/renderer/renderer.js:2355` |
| `reader_mode_font_size` | Font size | `napture/main/ipc/page-actions.js:176` |
| `reader_mode_font_smaller` | Smaller text | `napture/main/ipc/page-actions.js:177` |
| `reader_mode_font_larger` | Larger text | `napture/main/ipc/page-actions.js:178` |
| `reader_mode_theme` | Reader theme | `napture/main/ipc/page-actions.js:179` |
| `reader_mode_theme_auto` | Auto | `napture/main/ipc/page-actions.js:180` |
| `reader_mode_theme_light` | Light | `napture/main/ipc/page-actions.js:181` |
| `reader_mode_theme_sepia` | Sepia | `napture/main/ipc/page-actions.js:182` |
| `reader_mode_theme_dark` | Dark | `napture/main/ipc/page-actions.js:183` |
| `permission_wants_to` | wants to | `napture/main/overlays.js:1189` |
| `permission_show_notifications` | Show notifications | `napture/main/overlays.js:1171` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main/overlays.js:1166` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main/overlays.js:1169` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main/overlays.js:1165` |
| `permission_know_location` | Know your location | `napture/main/overlays.js:1172` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main/overlays.js:1173` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main/overlays.js:1192` |
| `permission_allow_once` | Allow this time | `napture/main/overlays.js:1193` |
| `permission_never_allow` | Never allow | `napture/main/overlays.js:1194` |
| `permission_block` | Block | `napture/main/overlays.js:1191` |
| `permission_allow` | Allow | `napture/main/overlays.js:1190` |
| `permission_preview` | Preview | `napture/main/overlays.js:1195` |
| `permission_stop_preview` | Stop preview | `napture/main/overlays.js:1196` |
| `permission_system_default` | System default | `napture/main/overlays.js:1197` |
| `permission_camera` | Camera | `napture/main/overlays.js:1198` |
| `permission_microphone` | Microphone | `napture/main/overlays.js:1199` |
| `permission_device` | Device | `napture/main/overlays.js:1200` |
| `permission_prompt_close` | Close | `napture/main/overlays.js:1201` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:34` |
| `loading_downloads` | Loading downloads... | — |
| `loading_history` | Loading history... | — |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1607` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:116` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:214` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:217` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:219` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:507` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:518` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:491` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:745` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:686` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:695` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:703` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:713` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:720` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:733` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:792` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:783` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:784` |
| `view_by_date` | By date | `napture/downloads-ui.js:755`<br>`napture/history-ui.js:778` |
| `view_by_group` | By group | `napture/history-ui.js:779` |
| `view_by_type` | By type | `napture/downloads-ui.js:756` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:763`<br>`napture/history-ui.js:786` |
| `download` | Download | `napture/main/overlays.js:272`<br>`napture/renderer/renderer.js:8420` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8430` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8430` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8427` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8456` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4657` |
| `unknown_size` | Unknown size | `napture/main/ipc/media.js:289`<br>`napture/main.js:7527` |
| `select_download_location` | Select Download Location | `napture/main/ipc/preferences.js:314` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main/ipc/media.js:379` |
| `download_failed` | The download failed. | `napture/main/ipc/media.js:364` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4878` |
| `status_done` | Done | `napture/main/overlays.js:273` |
| `status_downloading` | Downloading | `napture/main/overlays.js:277` |
| `status_downloading_dots` | Downloading... | `napture/main.js:7557`<br>`napture/renderer/renderer.js:4653`<br>`napture/renderer/renderer.js:4819`<br>`napture/renderer/renderer.js:6190`<br>`napture/renderer/renderer.js:8425` |
| `status_failed` | Failed | `napture/main/ipc/media.js:314`<br>`napture/main/ipc/media.js:363`<br>`napture/main/overlays.js:275` |
| `status_cancelled` | Cancelled | `napture/main/ipc/downloads.js:80`<br>`napture/main/ipc/downloads.js:97`<br>`napture/main/ipc/media.js:356`<br>`napture/main/overlays.js:279`<br>`napture/main.js:7612` |
| `status_paused` | Paused | `napture/main/ipc/downloads.js:45`<br>`napture/main.js:7580`<br>`napture/renderer/renderer.js:4652` |
| `status_resuming` | Resuming... | `napture/main/ipc/downloads.js:60` |
| `status_interrupted` | Interrupted | `napture/main.js:7617` |
| `status_just_now` | Just now | `napture/main/ipc/media.js:335`<br>`napture/main.js:7599` |
| `status_starting` | Starting… | `napture/main/ipc/media.js:290` |
| `status_calculating` | Calculating... | `napture/main.js:6568` |
| `status_finishing` | Finishing... | `napture/main.js:6571` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:6573` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:6574` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:6575` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main/ipc/media.js:282` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main/ipc/media.js:315`<br>`napture/main/ipc/media.js:318` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main/ipc/media.js:319` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4877` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2331` |
| `media_file` | Media file | `napture/renderer/renderer.js:4884` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4885` |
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
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:756` |
| `history_updated` | History updated. | `napture/history-ui.js:814` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:5388` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5389` |
| `history_older` | Older | `napture/renderer/renderer.js:5390` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8549` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8558` |
| `no_recent_downloads` | No recent downloads | `napture/main/overlays.js:268`<br>`napture/renderer/renderer.js:4682`<br>`napture/renderer/renderer.js:8411` |
| `no_recent_history` | No recent history | `napture/main/overlays.js:324` |
| `history_item` | History Item | `napture/main/overlays.js:328` |
| `clear_recent_history` | Clear recent history | `napture/main/overlays.js:381` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:802`<br>`napture/history-ui.js:824` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:806`<br>`napture/history-ui.js:828` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:810`<br>`napture/history-ui.js:832` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:814`<br>`napture/history-ui.js:836` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main/ipc/import.js:30` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main/ipc/import.js:33` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main/ipc/import.js:34` |
| `filter_json_files` | JSON Files (*.json) | `napture/main/ipc/import.js:35` |
| `filter_all_files` | All Files (*.*) | `napture/main/ipc/import.js:36` |
| `file_does_not_exist` | File does not exist | `napture/main/ipc/import.js:46` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main/ipc/import.js:67` |
| `import_completed` | Import Completed | `napture/main/ipc/import.js:76`<br>`napture/main/ipc/import.js:574` |
| `import_finished` | Import Finished | `napture/main/ipc/import.js:574` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main/ipc/import.js:77` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main/ipc/import.js:567` |
| `import_count_history` | {count} history items | `napture/main/ipc/import.js:568` |
| `import_count_cookies` | {count} cookies | `napture/main/ipc/import.js:569` |
| `import_summary` | Successfully imported {items}! | `napture/main/ipc/import.js:571` |
| `import_no_data` | No matching data found to import. | `napture/main/ipc/import.js:572` |
| `update_dialog_title` | Napture update | `napture/main/updater.js:457` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main/updater.js:458` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main/updater.js:459` |
| `copy_command` | Copy command | `napture/main/updater.js:460` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6193` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6196` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6205` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:6214` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2545` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1425` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1441` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1448` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1455` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1455` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1455` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1460` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1462` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1465` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1465` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1265` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1273` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:4810` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:4813` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:4818` |
| `about_architecture` | Architecture | `napture/main.js:4822` |
| `about_platform` | Platform | `napture/main.js:4826` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:4830` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:4831` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:4483`<br>`napture/main.js:4687` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1288` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1393` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:4577`<br>`napture/protocol-handler.js:1396` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:4600`<br>`napture/protocol-handler.js:1404` |
| `shortcuts_category_view` | View Controls | `napture/main.js:4631` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:4580`<br>`napture/protocol-handler.js:1398` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:4588` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:4592`<br>`napture/protocol-handler.js:1400` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:4607`<br>`napture/protocol-handler.js:1407` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:4611`<br>`napture/protocol-handler.js:1408` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:4615`<br>`napture/protocol-handler.js:1409` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:4619` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:4623` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:4634` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:461`<br>`napture/protocol-handler.js:468` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:471`<br>`napture/protocol-handler.js:478` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:472` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:479` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:481` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:482` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:484` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:485` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:487` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:488` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:490` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:491` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:493` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:494` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:496` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:497` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:499` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:618`<br>`napture/protocol-handler.js:747` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:619` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:620`<br>`napture/protocol-handler.js:748` |
| `error_site_unreachable` | Site Unreachable | `napture/protocol-handler.js:654`<br>`napture/protocol-handler.js:743` |
| `error_ne_unreachable_desc` | Napture was unable to resolve this domain across the authoritative Neweb (ne://) DNS cluster. | `napture/protocol-handler.js:744` |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:929` |

## Cute Engwish — `cute`

516 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `external_protocol_title` | Open another application? | `napture/main.js:866` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:867` |
| `external_protocol_detail` | {url} | `napture/main.js:868` |
| `external_protocol_open` | Open | `napture/main.js:862` |
| `external_protocol_cancel` | Cancel | `napture/main.js:862` |
| `napture_logo` | Napture Logo | `napture/main.js:4807`<br>`napture/protocol-handler.js:1260`<br>`napture/renderer/renderer.js:3084` |
| `napture_browser` | Napture Browser | `napture/main.js:4809` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4313` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main/overlays.js:409`<br>`napture/main.js:510`<br>`napture/renderer/renderer.js:2177`<br>`napture/renderer/renderer.js:2530`<br>`napture/renderer/renderer.js:4293`<br>`napture/renderer/renderer.js:4299` |
| `current` | Current | `napture/main/overlays.js:395`<br>`napture/renderer/renderer.js:2518`<br>`napture/renderer/renderer.js:4303` |
| `assigned` | Assigned | `napture/main/overlays.js:394`<br>`napture/renderer/renderer.js:2516` |
| `item` | Item | `napture/main/ipc/context-menu.js:68` |
| `tab` | Tab | `napture/renderer/renderer.js:2811`<br>`napture/renderer/renderer.js:9001` |
| `link` | Link | `napture/renderer/renderer.js:7600`<br>`napture/renderer/renderer.js:8297` |
| `tools` | Tools | `napture/renderer/renderer.js:7625`<br>`napture/renderer/renderer.js:7626` |
| `extension` | Extension | `napture/renderer/renderer.js:7578` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1157`<br>`napture/renderer/bookmarks.js:1355`<br>`napture/renderer/renderer.js:6781`<br>`napture/renderer/renderer.js:7553`<br>`napture/renderer/renderer.js:8289` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3063` |
| `back` | Back | `napture/main.js:722`<br>`napture/renderer/renderer.js:6775`<br>`napture/renderer/renderer.js:8268` |
| `forward` | Forward | `napture/main.js:732`<br>`napture/renderer/renderer.js:6776`<br>`napture/renderer/renderer.js:8275` |
| `reload` | Reload | `napture/main.js:742`<br>`napture/renderer/renderer.js:6777`<br>`napture/renderer/renderer.js:8282` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:4581`<br>`napture/main.js:4585` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main/overlays.js:315` |
| `show_all_history` | Show all history | `napture/main/overlays.js:371` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:8220` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6209` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6626` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6642` |
| `a_device` | A device | `napture/renderer/renderer.js:6626` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2444`<br>`napture/renderer/renderer.js:2816` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2443` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2815` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2818` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6602` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1322`<br>`napture/renderer/renderer.js:1324` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8875` |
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
| `play` | Play | `napture/renderer/renderer.js:6333`<br>`napture/renderer/renderer.js:6334`<br>`napture/renderer/renderer.js:6457`<br>`napture/renderer/renderer.js:6458` |
| `pause` | Pause | `napture/renderer/renderer.js:4717`<br>`napture/renderer/renderer.js:6333`<br>`napture/renderer/renderer.js:6334`<br>`napture/renderer/renderer.js:6457`<br>`napture/renderer/renderer.js:6458` |
| `resume` | Resume | `napture/renderer/renderer.js:4717` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5984` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5983` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5988`<br>`napture/renderer/renderer.js:5992`<br>`napture/renderer/renderer.js:5996` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5987`<br>`napture/renderer/renderer.js:5991`<br>`napture/renderer/renderer.js:5995` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8835`<br>`napture/renderer/renderer.js:8878` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8837` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8839`<br>`napture/renderer/renderer.js:9014` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8840` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8981` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3111` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3114` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3117` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3120` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3123` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7075`<br>`napture/renderer/renderer.js:7114` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7096` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7097` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7076`<br>`napture/renderer/renderer.js:7115` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6783`<br>`napture/renderer/renderer.js:7137` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6784`<br>`napture/renderer/renderer.js:7139` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6785` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6778`<br>`napture/renderer/renderer.js:8260` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7752` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7714` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7717` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7376` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7453` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:8182` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8332` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6775` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6776` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6777` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6778` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6779` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6780` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6781` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6782` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6783` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6784` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6785` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6744` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:539` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:570` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:574` |
| `copy_link_address` | Copy link address | `napture/main.js:578` |
| `copy_clean_link` | Copy clean link | `napture/main.js:590` |
| `paste_and_go` | Paste and Go | `napture/main.js:465` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:606` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:610` |
| `save_image_as` | Save image as... | `napture/main.js:614` |
| `copy_image` | Copy image | `napture/main.js:626`<br>`napture/main.js:683` |
| `copy_image_address` | Copy image address | `napture/main.js:649` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:665` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:669` |
| `copy_video_address` | Copy video address | `napture/main.js:706` |
| `save_as` | Save as... | `napture/main.js:753` |
| `print` | Print... | `napture/main.js:765` |
| `view_page_source` | View page source | `napture/main.js:779` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1086` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1087` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1088`<br>`napture/renderer/bookmarks.js:1100` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1089`<br>`napture/renderer/bookmarks.js:1103` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1092`<br>`napture/renderer/bookmarks.js:1710`<br>`napture/renderer/bookmarks.js:1895`<br>`napture/renderer/bookmarks.js:1990` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1093` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1098` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1102` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1121` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1121` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1127` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1127` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1134` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1135` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1138` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1154`<br>`napture/renderer/bookmarks.js:1323` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1160`<br>`napture/renderer/bookmarks.js:1366` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1178` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:892` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:152`<br>`napture/renderer/bookmarks.js:910`<br>`napture/renderer/bookmarks.js:912` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1408` |
| `import_what_label` | What to import | `napture/settings-ui.js:2125` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2126` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2129` |
| `data_history` | History | `napture/settings-ui.js:2130` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2131` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2137` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2139` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2143` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2144` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2146` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2150` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2151` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2153` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2157` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2158` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2160` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2164` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2165` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2167` |
| `search_engine_google` | Google | `napture/settings-ui.js:2182` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2183` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2184` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2185` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2186` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2223` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2224` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2227` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2228` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2229` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2271` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2272` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2275` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2276` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2277` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2306` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2307` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2311` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2368` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2429` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2430` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2436` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2437` |
| `test_all` | Test All | `napture/settings-ui.js:2474` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2482` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2483` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2495` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2498` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2499` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2500` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2518` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2553` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2568` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2581` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2582` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2598` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2608` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2609` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2610` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2611` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2612` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2613` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2614` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2429` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2656` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2627` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2628` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2629` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2630` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2631` |
| `inspect_element` | Inspect Element | `napture/main.js:793` |
| `menu_edit` | Edit | `napture/main.js:7118` |
| `menu_view` | View | `napture/main.js:7132` |
| `menu_window` | Window | `napture/main.js:7146` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main/overlays.js:418`<br>`napture/renderer/bookmarks.js:1119`<br>`napture/renderer/renderer.js:2542`<br>`napture/renderer/renderer.js:4309` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:4638` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `reader_mode` | Reader Mode | `napture/main/ipc/page-actions.js:172` |
| `exit_reader_mode` | Exit Reader Mode | — |
| `reader_mode_exit` | Exit reader mode | `napture/main/ipc/page-actions.js:173` |
| `reader_mode_by` | By {author} | `napture/main/ipc/page-actions.js:174` |
| `reader_mode_reading_time` | {minutes} min read | `napture/main/ipc/page-actions.js:175` |
| `reader_mode_unavailable` | Reader Mode is not available for this page. | `napture/renderer/renderer.js:2347` |
| `reader_mode_failed` | Could not open Reader Mode. | `napture/renderer/renderer.js:2346`<br>`napture/renderer/renderer.js:2355` |
| `reader_mode_font_size` | Font size | `napture/main/ipc/page-actions.js:176` |
| `reader_mode_font_smaller` | Smaller text | `napture/main/ipc/page-actions.js:177` |
| `reader_mode_font_larger` | Larger text | `napture/main/ipc/page-actions.js:178` |
| `reader_mode_theme` | Reader theme | `napture/main/ipc/page-actions.js:179` |
| `reader_mode_theme_auto` | Auto | `napture/main/ipc/page-actions.js:180` |
| `reader_mode_theme_light` | Light | `napture/main/ipc/page-actions.js:181` |
| `reader_mode_theme_sepia` | Sepia | `napture/main/ipc/page-actions.js:182` |
| `reader_mode_theme_dark` | Dark | `napture/main/ipc/page-actions.js:183` |
| `permission_wants_to` | wants to | `napture/main/overlays.js:1189` |
| `permission_show_notifications` | Show notifications | `napture/main/overlays.js:1171` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main/overlays.js:1166` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main/overlays.js:1169` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main/overlays.js:1165` |
| `permission_know_location` | Know your location | `napture/main/overlays.js:1172` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main/overlays.js:1173` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main/overlays.js:1192` |
| `permission_allow_once` | Allow this time | `napture/main/overlays.js:1193` |
| `permission_never_allow` | Never allow | `napture/main/overlays.js:1194` |
| `permission_block` | Block | `napture/main/overlays.js:1191` |
| `permission_allow` | Allow | `napture/main/overlays.js:1190` |
| `permission_preview` | Preview | `napture/main/overlays.js:1195` |
| `permission_stop_preview` | Stop preview | `napture/main/overlays.js:1196` |
| `permission_system_default` | System default | `napture/main/overlays.js:1197` |
| `permission_camera` | Camera | `napture/main/overlays.js:1198` |
| `permission_microphone` | Microphone | `napture/main/overlays.js:1199` |
| `permission_device` | Device | `napture/main/overlays.js:1200` |
| `permission_prompt_close` | Close | `napture/main/overlays.js:1201` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:34` |
| `loading_downloads` | Loading downloads... | — |
| `loading_history` | Loading history... | — |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1607` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:116` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:214` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:217` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:219` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:507` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:518` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:491` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:745` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:686` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:695` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:703` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:713` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:720` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:733` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:792` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:783` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:784` |
| `view_by_date` | By date | `napture/downloads-ui.js:755`<br>`napture/history-ui.js:778` |
| `view_by_group` | By group | `napture/history-ui.js:779` |
| `view_by_type` | By type | `napture/downloads-ui.js:756` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:763`<br>`napture/history-ui.js:786` |
| `download` | Download | `napture/main/overlays.js:272`<br>`napture/renderer/renderer.js:8420` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8430` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8430` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8427` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8456` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4657` |
| `unknown_size` | Unknown size | `napture/main/ipc/media.js:289`<br>`napture/main.js:7527` |
| `select_download_location` | Select Download Location | `napture/main/ipc/preferences.js:314` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main/ipc/media.js:379` |
| `download_failed` | The download failed. | `napture/main/ipc/media.js:364` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4878` |
| `status_done` | Done | `napture/main/overlays.js:273` |
| `status_downloading` | Downloading | `napture/main/overlays.js:277` |
| `status_downloading_dots` | Downloading... | `napture/main.js:7557`<br>`napture/renderer/renderer.js:4653`<br>`napture/renderer/renderer.js:4819`<br>`napture/renderer/renderer.js:6190`<br>`napture/renderer/renderer.js:8425` |
| `status_failed` | Failed | `napture/main/ipc/media.js:314`<br>`napture/main/ipc/media.js:363`<br>`napture/main/overlays.js:275` |
| `status_cancelled` | Cancelled | `napture/main/ipc/downloads.js:80`<br>`napture/main/ipc/downloads.js:97`<br>`napture/main/ipc/media.js:356`<br>`napture/main/overlays.js:279`<br>`napture/main.js:7612` |
| `status_paused` | Paused | `napture/main/ipc/downloads.js:45`<br>`napture/main.js:7580`<br>`napture/renderer/renderer.js:4652` |
| `status_resuming` | Resuming... | `napture/main/ipc/downloads.js:60` |
| `status_interrupted` | Interrupted | `napture/main.js:7617` |
| `status_just_now` | Just now | `napture/main/ipc/media.js:335`<br>`napture/main.js:7599` |
| `status_starting` | Starting… | `napture/main/ipc/media.js:290` |
| `status_calculating` | Calculating... | `napture/main.js:6568` |
| `status_finishing` | Finishing... | `napture/main.js:6571` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:6573` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:6574` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:6575` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main/ipc/media.js:282` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main/ipc/media.js:315`<br>`napture/main/ipc/media.js:318` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main/ipc/media.js:319` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4877` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2331` |
| `media_file` | Media file | `napture/renderer/renderer.js:4884` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4885` |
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
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:756` |
| `history_updated` | History updated. | `napture/history-ui.js:814` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:5388` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5389` |
| `history_older` | Older | `napture/renderer/renderer.js:5390` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8549` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8558` |
| `no_recent_downloads` | No recent downloads | `napture/main/overlays.js:268`<br>`napture/renderer/renderer.js:4682`<br>`napture/renderer/renderer.js:8411` |
| `no_recent_history` | No recent history | `napture/main/overlays.js:324` |
| `history_item` | History Item | `napture/main/overlays.js:328` |
| `clear_recent_history` | Clear recent history | `napture/main/overlays.js:381` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:802`<br>`napture/history-ui.js:824` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:806`<br>`napture/history-ui.js:828` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:810`<br>`napture/history-ui.js:832` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:814`<br>`napture/history-ui.js:836` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main/ipc/import.js:30` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main/ipc/import.js:33` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main/ipc/import.js:34` |
| `filter_json_files` | JSON Files (*.json) | `napture/main/ipc/import.js:35` |
| `filter_all_files` | All Files (*.*) | `napture/main/ipc/import.js:36` |
| `file_does_not_exist` | File does not exist | `napture/main/ipc/import.js:46` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main/ipc/import.js:67` |
| `import_completed` | Import Completed | `napture/main/ipc/import.js:76`<br>`napture/main/ipc/import.js:574` |
| `import_finished` | Import Finished | `napture/main/ipc/import.js:574` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main/ipc/import.js:77` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main/ipc/import.js:567` |
| `import_count_history` | {count} history items | `napture/main/ipc/import.js:568` |
| `import_count_cookies` | {count} cookies | `napture/main/ipc/import.js:569` |
| `import_summary` | Successfully imported {items}! | `napture/main/ipc/import.js:571` |
| `import_no_data` | No matching data found to import. | `napture/main/ipc/import.js:572` |
| `update_dialog_title` | Napture update | `napture/main/updater.js:457` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main/updater.js:458` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main/updater.js:459` |
| `copy_command` | Copy command | `napture/main/updater.js:460` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6193` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6196` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6205` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:6214` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2545` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1425` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1441` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1448` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1455` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1455` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1455` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1460` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1462` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1465` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1465` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1265` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1273` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:4810` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:4813` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:4818` |
| `about_architecture` | Architecture | `napture/main.js:4822` |
| `about_platform` | Platform | `napture/main.js:4826` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:4830` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:4831` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:4483`<br>`napture/main.js:4687` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1288` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1393` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:4577`<br>`napture/protocol-handler.js:1396` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:4600`<br>`napture/protocol-handler.js:1404` |
| `shortcuts_category_view` | View Controls | `napture/main.js:4631` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:4580`<br>`napture/protocol-handler.js:1398` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:4588` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:4592`<br>`napture/protocol-handler.js:1400` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:4607`<br>`napture/protocol-handler.js:1407` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:4611`<br>`napture/protocol-handler.js:1408` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:4615`<br>`napture/protocol-handler.js:1409` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:4619` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:4623` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:4634` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:461`<br>`napture/protocol-handler.js:468` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:471`<br>`napture/protocol-handler.js:478` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:472` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:479` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:481` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:482` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:484` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:485` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:487` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:488` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:490` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:491` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:493` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:494` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:496` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:497` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:499` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:618`<br>`napture/protocol-handler.js:747` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:619` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:620`<br>`napture/protocol-handler.js:748` |
| `error_site_unreachable` | Site Unreachable | `napture/protocol-handler.js:654`<br>`napture/protocol-handler.js:743` |
| `error_ne_unreachable_desc` | Napture was unable to resolve this domain across the authoritative Neweb (ne://) DNS cluster. | `napture/protocol-handler.js:744` |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:929` |
