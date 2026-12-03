# Translation status

English (`en-US`) is the source of truth with 691 strings. Every other locale in
`napture/i18n.js` is compared against it, so a new language appears here as soon as it is
added.

## Coverage

| Language | Code | Translated | Completeness | Identical to English |
| --- | --- | --- | --- | --- |
| English (United States) | `en-US` | 691/691 | 100.0% | — |
| English (Canadian) | `en-CA` | 190/691 | 27.5% | 140 |
| Cute Engwish | `cute` | 190/691 | 27.5% | 5 |

## English (Canadian) — `en-CA`

501 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `external_protocol_title` | Open another application? | `napture/main.js:2301` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:2302` |
| `external_protocol_detail` | {url} | `napture/main.js:2303` |
| `external_protocol_open` | Open | `napture/main.js:2297` |
| `external_protocol_cancel` | Cancel | `napture/main.js:2297` |
| `napture_logo` | Napture Logo | `napture/main.js:6980`<br>`napture/protocol-handler.js:1260`<br>`napture/renderer/renderer.js:3047` |
| `napture_browser` | Napture Browser | `napture/main.js:6982` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4269` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main.js:570`<br>`napture/main.js:1886`<br>`napture/renderer/renderer.js:2160`<br>`napture/renderer/renderer.js:2493`<br>`napture/renderer/renderer.js:4249`<br>`napture/renderer/renderer.js:4255` |
| `current` | Current | `napture/main.js:556`<br>`napture/renderer/renderer.js:2481`<br>`napture/renderer/renderer.js:4259` |
| `assigned` | Assigned | `napture/main.js:555`<br>`napture/renderer/renderer.js:2479` |
| `item` | Item | `napture/main.js:1745` |
| `tab` | Tab | `napture/renderer/renderer.js:2774`<br>`napture/renderer/renderer.js:8957` |
| `link` | Link | `napture/renderer/renderer.js:7556`<br>`napture/renderer/renderer.js:8253` |
| `tools` | Tools | `napture/renderer/renderer.js:7581`<br>`napture/renderer/renderer.js:7582` |
| `extension` | Extension | `napture/renderer/renderer.js:7534` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1158`<br>`napture/renderer/bookmarks.js:1356`<br>`napture/renderer/renderer.js:6737`<br>`napture/renderer/renderer.js:7509`<br>`napture/renderer/renderer.js:8245` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3026` |
| `back` | Back | `napture/main.js:2098`<br>`napture/renderer/renderer.js:6731`<br>`napture/renderer/renderer.js:8224` |
| `forward` | Forward | `napture/main.js:2108`<br>`napture/renderer/renderer.js:6732`<br>`napture/renderer/renderer.js:8231` |
| `reload` | Reload | `napture/main.js:2118`<br>`napture/renderer/renderer.js:6733`<br>`napture/renderer/renderer.js:8238` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:6752`<br>`napture/main.js:6756` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main.js:476` |
| `show_all_history` | Show all history | `napture/main.js:532` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:8176` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6165` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6582` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6598` |
| `a_device` | A device | `napture/renderer/renderer.js:6582` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2407`<br>`napture/renderer/renderer.js:2779` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2406` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2778` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2781` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6558` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1307`<br>`napture/renderer/renderer.js:1309` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8831` |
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
| `play` | Play | `napture/renderer/renderer.js:6289`<br>`napture/renderer/renderer.js:6290`<br>`napture/renderer/renderer.js:6413`<br>`napture/renderer/renderer.js:6414` |
| `pause` | Pause | `napture/renderer/renderer.js:4673`<br>`napture/renderer/renderer.js:6289`<br>`napture/renderer/renderer.js:6290`<br>`napture/renderer/renderer.js:6413`<br>`napture/renderer/renderer.js:6414` |
| `resume` | Resume | `napture/renderer/renderer.js:4673` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5940` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5939` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5944`<br>`napture/renderer/renderer.js:5948`<br>`napture/renderer/renderer.js:5952` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5943`<br>`napture/renderer/renderer.js:5947`<br>`napture/renderer/renderer.js:5951` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8791`<br>`napture/renderer/renderer.js:8834` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8793` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8795`<br>`napture/renderer/renderer.js:8970` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8796` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8937` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3074` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3077` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3080` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3083` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3086` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7031`<br>`napture/renderer/renderer.js:7070` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7052` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7053` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7032`<br>`napture/renderer/renderer.js:7071` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6739`<br>`napture/renderer/renderer.js:7093` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6740`<br>`napture/renderer/renderer.js:7095` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6741` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6734`<br>`napture/renderer/renderer.js:8216` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7708` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7670` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7673` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7332` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7409` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:8138` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8288` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6731` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6732` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6733` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6734` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6735` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6736` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6737` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6738` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6739` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6740` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6741` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6700` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:1915` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:1946` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:1950` |
| `copy_link_address` | Copy link address | `napture/main.js:1954` |
| `copy_clean_link` | Copy clean link | `napture/main.js:1966` |
| `paste_and_go` | Paste and Go | `napture/main.js:1841` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:1982` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:1986` |
| `save_image_as` | Save image as... | `napture/main.js:1990` |
| `copy_image` | Copy image | `napture/main.js:2002`<br>`napture/main.js:2059` |
| `copy_image_address` | Copy image address | `napture/main.js:2025` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:2041` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:2045` |
| `copy_video_address` | Copy video address | `napture/main.js:2082` |
| `save_as` | Save as... | `napture/main.js:2129` |
| `print` | Print... | `napture/main.js:2141` |
| `view_page_source` | View page source | `napture/main.js:2155` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1087` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1088` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1089`<br>`napture/renderer/bookmarks.js:1101` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1090`<br>`napture/renderer/bookmarks.js:1104` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1093`<br>`napture/renderer/bookmarks.js:1711`<br>`napture/renderer/bookmarks.js:1896`<br>`napture/renderer/bookmarks.js:1991` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1094` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1099` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1103` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1122` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1122` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1128` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1128` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1135` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1136` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1139` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1155`<br>`napture/renderer/bookmarks.js:1324` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1161`<br>`napture/renderer/bookmarks.js:1367` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1179` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:893` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:153`<br>`napture/renderer/bookmarks.js:911`<br>`napture/renderer/bookmarks.js:913` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1409` |
| `import_what_label` | What to import | `napture/settings-ui.js:2127` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2128` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2131` |
| `data_history` | History | `napture/settings-ui.js:2132` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2133` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2139` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2141` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2145` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2146` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2148` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2152` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2153` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2155` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2159` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2160` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2162` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2166` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2167` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2169` |
| `search_engine_google` | Google | `napture/settings-ui.js:2184` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2185` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2186` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2187` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2188` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2225` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2226` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2229` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2230` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2231` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2273` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2274` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2277` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2278` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2279` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2308` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2309` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2313` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2370` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2431` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2432` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2438` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2439` |
| `test_all` | Test All | `napture/settings-ui.js:2476` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2484` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2485` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2497` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2500` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2501` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2502` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2520` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2555` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2570` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2583` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2584` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2600` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2610` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2611` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2612` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2613` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2614` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2615` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2616` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2431` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2658` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2629` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2630` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2631` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2632` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2633` |
| `inspect_element` | Inspect Element | `napture/main.js:2169` |
| `menu_edit` | Edit | `napture/main.js:11164` |
| `menu_view` | View | `napture/main.js:11178` |
| `menu_window` | Window | `napture/main.js:11192` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main.js:579`<br>`napture/renderer/bookmarks.js:1120`<br>`napture/renderer/renderer.js:2505`<br>`napture/renderer/renderer.js:4265` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:6809` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `permission_wants_to` | wants to | `napture/main.js:1349` |
| `permission_show_notifications` | Show notifications | `napture/main.js:1331` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main.js:1326` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main.js:1329` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main.js:1325` |
| `permission_know_location` | Know your location | `napture/main.js:1332` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main.js:1333` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main.js:1352` |
| `permission_allow_once` | Allow this time | `napture/main.js:1353` |
| `permission_never_allow` | Never allow | `napture/main.js:1354` |
| `permission_block` | Block | `napture/main.js:1351` |
| `permission_allow` | Allow | `napture/main.js:1350` |
| `permission_preview` | Preview | `napture/main.js:1355` |
| `permission_stop_preview` | Stop preview | `napture/main.js:1356` |
| `permission_system_default` | System default | `napture/main.js:1357` |
| `permission_camera` | Camera | `napture/main.js:1358` |
| `permission_microphone` | Microphone | `napture/main.js:1359` |
| `permission_device` | Device | `napture/main.js:1360` |
| `permission_prompt_close` | Close | `napture/main.js:1361` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:36` |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1608` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:116` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:214` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:217` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:219` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:507` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:518` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:491` |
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
| `download` | Download | `napture/main.js:433`<br>`napture/renderer/renderer.js:8376` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8386` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8386` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8383` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8412` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4613` |
| `unknown_size` | Unknown size | `napture/main.js:10444`<br>`napture/main.js:11573` |
| `select_download_location` | Select Download Location | `napture/main.js:8677` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main.js:10534` |
| `download_failed` | The download failed. | `napture/main.js:10519` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4834` |
| `status_done` | Done | `napture/main.js:434` |
| `status_downloading` | Downloading | `napture/main.js:438` |
| `status_downloading_dots` | Downloading... | `napture/main.js:11603`<br>`napture/renderer/renderer.js:4609`<br>`napture/renderer/renderer.js:4775`<br>`napture/renderer/renderer.js:6146`<br>`napture/renderer/renderer.js:8381` |
| `status_failed` | Failed | `napture/main.js:436`<br>`napture/main.js:10469`<br>`napture/main.js:10518` |
| `status_cancelled` | Cancelled | `napture/main.js:440`<br>`napture/main.js:10275`<br>`napture/main.js:10292`<br>`napture/main.js:10511`<br>`napture/main.js:11658` |
| `status_paused` | Paused | `napture/main.js:10240`<br>`napture/main.js:11626`<br>`napture/renderer/renderer.js:4608` |
| `status_resuming` | Resuming... | `napture/main.js:10255` |
| `status_interrupted` | Interrupted | `napture/main.js:11663` |
| `status_just_now` | Just now | `napture/main.js:10490`<br>`napture/main.js:11645` |
| `status_starting` | Starting… | `napture/main.js:10445` |
| `status_calculating` | Calculating... | `napture/main.js:10170` |
| `status_finishing` | Finishing... | `napture/main.js:10173` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:10175` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:10176` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:10177` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main.js:10437` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main.js:10470`<br>`napture/main.js:10473` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main.js:10474` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4833` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2312` |
| `media_file` | Media file | `napture/renderer/renderer.js:4840` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4841` |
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
| `history_today` | Today | `napture/renderer/renderer.js:5344` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5345` |
| `history_older` | Older | `napture/renderer/renderer.js:5346` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8505` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8514` |
| `no_recent_downloads` | No recent downloads | `napture/main.js:429`<br>`napture/renderer/renderer.js:4638`<br>`napture/renderer/renderer.js:8367` |
| `no_recent_history` | No recent history | `napture/main.js:485` |
| `history_item` | History Item | `napture/main.js:489` |
| `clear_recent_history` | Clear recent history | `napture/main.js:542` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:804`<br>`napture/history-ui.js:826` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:808`<br>`napture/history-ui.js:830` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:812`<br>`napture/history-ui.js:834` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:816`<br>`napture/history-ui.js:838` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main.js:8966` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main.js:8969` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main.js:8970` |
| `filter_json_files` | JSON Files (*.json) | `napture/main.js:8971` |
| `filter_all_files` | All Files (*.*) | `napture/main.js:8972` |
| `file_does_not_exist` | File does not exist | `napture/main.js:8982` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main.js:9003` |
| `import_completed` | Import Completed | `napture/main.js:9012`<br>`napture/main.js:9559` |
| `import_finished` | Import Finished | `napture/main.js:9559` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main.js:9013` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main.js:9552` |
| `import_count_history` | {count} history items | `napture/main.js:9553` |
| `import_count_cookies` | {count} cookies | `napture/main.js:9554` |
| `import_summary` | Successfully imported {items}! | `napture/main.js:9556` |
| `import_no_data` | No matching data found to import. | `napture/main.js:9557` |
| `update_dialog_title` | Napture update | `napture/main.js:12155` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main.js:12156` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main.js:12157` |
| `copy_command` | Copy command | `napture/main.js:12158` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6149` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6152` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6161` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:6170` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:3644` |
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
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:6983` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:6986` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:6991` |
| `about_architecture` | Architecture | `napture/main.js:6995` |
| `about_platform` | Platform | `napture/main.js:6999` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:7003` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:7004` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:6654`<br>`napture/main.js:6850` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1288` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1393` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:6748`<br>`napture/protocol-handler.js:1396` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:6771`<br>`napture/protocol-handler.js:1404` |
| `shortcuts_category_view` | View Controls | `napture/main.js:6802` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:6751`<br>`napture/protocol-handler.js:1398` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:6759` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:6763`<br>`napture/protocol-handler.js:1400` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:6778`<br>`napture/protocol-handler.js:1407` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:6782`<br>`napture/protocol-handler.js:1408` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:6786`<br>`napture/protocol-handler.js:1409` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:6790` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:6794` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:6805` |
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

501 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `external_protocol_title` | Open another application? | `napture/main.js:2301` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:2302` |
| `external_protocol_detail` | {url} | `napture/main.js:2303` |
| `external_protocol_open` | Open | `napture/main.js:2297` |
| `external_protocol_cancel` | Cancel | `napture/main.js:2297` |
| `napture_logo` | Napture Logo | `napture/main.js:6980`<br>`napture/protocol-handler.js:1260`<br>`napture/renderer/renderer.js:3047` |
| `napture_browser` | Napture Browser | `napture/main.js:6982` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4269` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main.js:570`<br>`napture/main.js:1886`<br>`napture/renderer/renderer.js:2160`<br>`napture/renderer/renderer.js:2493`<br>`napture/renderer/renderer.js:4249`<br>`napture/renderer/renderer.js:4255` |
| `current` | Current | `napture/main.js:556`<br>`napture/renderer/renderer.js:2481`<br>`napture/renderer/renderer.js:4259` |
| `assigned` | Assigned | `napture/main.js:555`<br>`napture/renderer/renderer.js:2479` |
| `item` | Item | `napture/main.js:1745` |
| `tab` | Tab | `napture/renderer/renderer.js:2774`<br>`napture/renderer/renderer.js:8957` |
| `link` | Link | `napture/renderer/renderer.js:7556`<br>`napture/renderer/renderer.js:8253` |
| `tools` | Tools | `napture/renderer/renderer.js:7581`<br>`napture/renderer/renderer.js:7582` |
| `extension` | Extension | `napture/renderer/renderer.js:7534` |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:1158`<br>`napture/renderer/bookmarks.js:1356`<br>`napture/renderer/renderer.js:6737`<br>`napture/renderer/renderer.js:7509`<br>`napture/renderer/renderer.js:8245` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3026` |
| `back` | Back | `napture/main.js:2098`<br>`napture/renderer/renderer.js:6731`<br>`napture/renderer/renderer.js:8224` |
| `forward` | Forward | `napture/main.js:2108`<br>`napture/renderer/renderer.js:6732`<br>`napture/renderer/renderer.js:8231` |
| `reload` | Reload | `napture/main.js:2118`<br>`napture/renderer/renderer.js:6733`<br>`napture/renderer/renderer.js:8238` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:6752`<br>`napture/main.js:6756` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main.js:476` |
| `show_all_history` | Show all history | `napture/main.js:532` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | `napture/renderer/renderer.js:8176` |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6165` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:6582` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:6598` |
| `a_device` | A device | `napture/renderer/renderer.js:6582` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2407`<br>`napture/renderer/renderer.js:2779` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2406` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:2778` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:2781` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:6558` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1307`<br>`napture/renderer/renderer.js:1309` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:8831` |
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
| `play` | Play | `napture/renderer/renderer.js:6289`<br>`napture/renderer/renderer.js:6290`<br>`napture/renderer/renderer.js:6413`<br>`napture/renderer/renderer.js:6414` |
| `pause` | Pause | `napture/renderer/renderer.js:4673`<br>`napture/renderer/renderer.js:6289`<br>`napture/renderer/renderer.js:6290`<br>`napture/renderer/renderer.js:6413`<br>`napture/renderer/renderer.js:6414` |
| `resume` | Resume | `napture/renderer/renderer.js:4673` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:5940` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:5939` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:5944`<br>`napture/renderer/renderer.js:5948`<br>`napture/renderer/renderer.js:5952` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:5943`<br>`napture/renderer/renderer.js:5947`<br>`napture/renderer/renderer.js:5951` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:8791`<br>`napture/renderer/renderer.js:8834` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:8793` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:8795`<br>`napture/renderer/renderer.js:8970` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:8796` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:8937` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3074` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3077` |
| `security_ne_protocol` | Authoritative Neweb Protocol (ne://) | `napture/renderer/renderer.js:3080` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3083` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3086` |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7031`<br>`napture/renderer/renderer.js:7070` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7052` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7053` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7032`<br>`napture/renderer/renderer.js:7071` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:6739`<br>`napture/renderer/renderer.js:7093` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:6740`<br>`napture/renderer/renderer.js:7095` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:6741` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:6734`<br>`napture/renderer/renderer.js:8216` |
| `toolbar_add_hint` | + Add | `napture/renderer/renderer.js:7708` |
| `toolbar_already_in_use` | {name} (Already in use) | `napture/renderer/renderer.js:7670` |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | `napture/renderer/renderer.js:7673` |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | `napture/renderer/renderer.js:7332` |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | `napture/renderer/renderer.js:7409` |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | `napture/renderer/renderer.js:8138` |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | `napture/renderer/renderer.js:8288` |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:6731` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:6732` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:6733` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:6734` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:6735` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:6736` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | `napture/renderer/renderer.js:6737` |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:6738` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:6739` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:6740` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:6741` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:6700` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:1915` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:1946` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:1950` |
| `copy_link_address` | Copy link address | `napture/main.js:1954` |
| `copy_clean_link` | Copy clean link | `napture/main.js:1966` |
| `paste_and_go` | Paste and Go | `napture/main.js:1841` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:1982` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:1986` |
| `save_image_as` | Save image as... | `napture/main.js:1990` |
| `copy_image` | Copy image | `napture/main.js:2002`<br>`napture/main.js:2059` |
| `copy_image_address` | Copy image address | `napture/main.js:2025` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:2041` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:2045` |
| `copy_video_address` | Copy video address | `napture/main.js:2082` |
| `save_as` | Save as... | `napture/main.js:2129` |
| `print` | Print... | `napture/main.js:2141` |
| `view_page_source` | View page source | `napture/main.js:2155` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1087` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1088` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1089`<br>`napture/renderer/bookmarks.js:1101` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1090`<br>`napture/renderer/bookmarks.js:1104` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1093`<br>`napture/renderer/bookmarks.js:1711`<br>`napture/renderer/bookmarks.js:1896`<br>`napture/renderer/bookmarks.js:1991` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1094` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1099` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1103` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1122` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1122` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1128` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1128` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1135` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1136` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1139` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1155`<br>`napture/renderer/bookmarks.js:1324` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1161`<br>`napture/renderer/bookmarks.js:1367` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1179` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:893` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:153`<br>`napture/renderer/bookmarks.js:911`<br>`napture/renderer/bookmarks.js:913` |
| `folder` | Folder | `napture/renderer/bookmarks.js:1409` |
| `import_what_label` | What to import | `napture/settings-ui.js:2127` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2128` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2131` |
| `data_history` | History | `napture/settings-ui.js:2132` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2133` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2139` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2141` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2145` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2146` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2148` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2152` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2153` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2155` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2159` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2160` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2162` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2166` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2167` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2169` |
| `search_engine_google` | Google | `napture/settings-ui.js:2184` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2185` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2186` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2187` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2188` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2225` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2226` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2229` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2230` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2231` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2273` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2274` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2277` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2278` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2279` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2308` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2309` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2313` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2370` |
| `memory_saver_label` | Memory Saver | `napture/settings-ui.js:2431` |
| `memory_saver_desc` | Sleep unused background tabs and free their memory. Tabs stay awake while you are using them, when pinned, or while playing audio, and restore with their back/forward history and scroll position. | `napture/settings-ui.js:2432` |
| `target_memory_label` | Target Memory Usage (MB) | `napture/settings-ui.js:2438` |
| `target_memory_desc` | Sleep tabs sooner when Napture is using more than this much memory | `napture/settings-ui.js:2439` |
| `test_all` | Test All | `napture/settings-ui.js:2476` |
| `neweb_dns_resolvers` | Neweb DNS Resolvers | `napture/settings-ui.js:2484` |
| `neweb_dns_resolvers_desc` | Prioritized resolution cluster. Queries the top node and fails over sequentially if unreachable. | `napture/settings-ui.js:2485` |
| `dns_add_nodes_desc` | Configure additional DNS responder nodes | `napture/settings-ui.js:2497` |
| `resolver_name_placeholder` | Name (optional) | `napture/settings-ui.js:2500` |
| `resolver_host_placeholder` | IP / Host | `napture/settings-ui.js:2501` |
| `resolver_port_placeholder` | Port | `napture/settings-ui.js:2502` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2520` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2555` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2570` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2583` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2584` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2600` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2610` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2611` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2612` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2613` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2614` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2615` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2616` |
| `alpha_badge` | Alpha | `napture/settings-ui.js:2431` |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2658` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2629` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2630` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2631` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2632` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2633` |
| `inspect_element` | Inspect Element | `napture/main.js:2169` |
| `menu_edit` | Edit | `napture/main.js:11164` |
| `menu_view` | View | `napture/main.js:11178` |
| `menu_window` | Window | `napture/main.js:11192` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main.js:579`<br>`napture/renderer/bookmarks.js:1120`<br>`napture/renderer/renderer.js:2505`<br>`napture/renderer/renderer.js:4265` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:6809` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `permission_wants_to` | wants to | `napture/main.js:1349` |
| `permission_show_notifications` | Show notifications | `napture/main.js:1331` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main.js:1326` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main.js:1329` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main.js:1325` |
| `permission_know_location` | Know your location | `napture/main.js:1332` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main.js:1333` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main.js:1352` |
| `permission_allow_once` | Allow this time | `napture/main.js:1353` |
| `permission_never_allow` | Never allow | `napture/main.js:1354` |
| `permission_block` | Block | `napture/main.js:1351` |
| `permission_allow` | Allow | `napture/main.js:1350` |
| `permission_preview` | Preview | `napture/main.js:1355` |
| `permission_stop_preview` | Stop preview | `napture/main.js:1356` |
| `permission_system_default` | System default | `napture/main.js:1357` |
| `permission_camera` | Camera | `napture/main.js:1358` |
| `permission_microphone` | Microphone | `napture/main.js:1359` |
| `permission_device` | Device | `napture/main.js:1360` |
| `permission_prompt_close` | Close | `napture/main.js:1361` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:36` |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1608` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:59` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:116` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:214` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:217` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:219` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:507` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:518` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:491` |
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
| `download` | Download | `napture/main.js:433`<br>`napture/renderer/renderer.js:8376` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8386` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8386` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8383` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8412` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:4613` |
| `unknown_size` | Unknown size | `napture/main.js:10444`<br>`napture/main.js:11573` |
| `select_download_location` | Select Download Location | `napture/main.js:8677` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main.js:10534` |
| `download_failed` | The download failed. | `napture/main.js:10519` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:4834` |
| `status_done` | Done | `napture/main.js:434` |
| `status_downloading` | Downloading | `napture/main.js:438` |
| `status_downloading_dots` | Downloading... | `napture/main.js:11603`<br>`napture/renderer/renderer.js:4609`<br>`napture/renderer/renderer.js:4775`<br>`napture/renderer/renderer.js:6146`<br>`napture/renderer/renderer.js:8381` |
| `status_failed` | Failed | `napture/main.js:436`<br>`napture/main.js:10469`<br>`napture/main.js:10518` |
| `status_cancelled` | Cancelled | `napture/main.js:440`<br>`napture/main.js:10275`<br>`napture/main.js:10292`<br>`napture/main.js:10511`<br>`napture/main.js:11658` |
| `status_paused` | Paused | `napture/main.js:10240`<br>`napture/main.js:11626`<br>`napture/renderer/renderer.js:4608` |
| `status_resuming` | Resuming... | `napture/main.js:10255` |
| `status_interrupted` | Interrupted | `napture/main.js:11663` |
| `status_just_now` | Just now | `napture/main.js:10490`<br>`napture/main.js:11645` |
| `status_starting` | Starting… | `napture/main.js:10445` |
| `status_calculating` | Calculating... | `napture/main.js:10170` |
| `status_finishing` | Finishing... | `napture/main.js:10173` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:10175` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:10176` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:10177` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main.js:10437` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main.js:10470`<br>`napture/main.js:10473` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main.js:10474` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:4833` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2312` |
| `media_file` | Media file | `napture/renderer/renderer.js:4840` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:4841` |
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
| `history_today` | Today | `napture/renderer/renderer.js:5344` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:5345` |
| `history_older` | Older | `napture/renderer/renderer.js:5346` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8505` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8514` |
| `no_recent_downloads` | No recent downloads | `napture/main.js:429`<br>`napture/renderer/renderer.js:4638`<br>`napture/renderer/renderer.js:8367` |
| `no_recent_history` | No recent history | `napture/main.js:485` |
| `history_item` | History Item | `napture/main.js:489` |
| `clear_recent_history` | Clear recent history | `napture/main.js:542` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:804`<br>`napture/history-ui.js:826` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:808`<br>`napture/history-ui.js:830` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:812`<br>`napture/history-ui.js:834` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:816`<br>`napture/history-ui.js:838` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main.js:8966` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main.js:8969` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main.js:8970` |
| `filter_json_files` | JSON Files (*.json) | `napture/main.js:8971` |
| `filter_all_files` | All Files (*.*) | `napture/main.js:8972` |
| `file_does_not_exist` | File does not exist | `napture/main.js:8982` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main.js:9003` |
| `import_completed` | Import Completed | `napture/main.js:9012`<br>`napture/main.js:9559` |
| `import_finished` | Import Finished | `napture/main.js:9559` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main.js:9013` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main.js:9552` |
| `import_count_history` | {count} history items | `napture/main.js:9553` |
| `import_count_cookies` | {count} cookies | `napture/main.js:9554` |
| `import_summary` | Successfully imported {items}! | `napture/main.js:9556` |
| `import_no_data` | No matching data found to import. | `napture/main.js:9557` |
| `update_dialog_title` | Napture update | `napture/main.js:12155` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main.js:12156` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main.js:12157` |
| `copy_command` | Copy command | `napture/main.js:12158` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6149` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6152` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6161` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:6170` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:3644` |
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
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:6983` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:6986` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:6991` |
| `about_architecture` | Architecture | `napture/main.js:6995` |
| `about_platform` | Platform | `napture/main.js:6999` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:7003` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:7004` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:6654`<br>`napture/main.js:6850` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1288` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1393` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:6748`<br>`napture/protocol-handler.js:1396` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:6771`<br>`napture/protocol-handler.js:1404` |
| `shortcuts_category_view` | View Controls | `napture/main.js:6802` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:6751`<br>`napture/protocol-handler.js:1398` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:6759` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:6763`<br>`napture/protocol-handler.js:1400` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:6778`<br>`napture/protocol-handler.js:1407` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:6782`<br>`napture/protocol-handler.js:1408` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:6786`<br>`napture/protocol-handler.js:1409` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:6790` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:6794` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:6805` |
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
