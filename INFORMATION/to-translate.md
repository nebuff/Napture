# Translation status

English (`en-US`) is the source of truth with 797 strings. Every other locale in
`napture/i18n.js` is compared against it, so a new language appears here as soon as it is
added.

## Coverage

| Language | Code | Translated | Completeness | Identical to English |
| --- | --- | --- | --- | --- |
| English (United States) | `en-US` | 797/797 | 100.0% | — |
| English (Canadian) | `en-CA` | 185/797 | 23.2% | 135 |
| Cute Engwish | `cute` | 185/797 | 23.2% | 5 |

## English (Canadian) — `en-CA`

612 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `nav_grimoire` | Grimoire | `napture/settings-ui.js:318` |
| `sec_grimoire` | Grimoire | `napture/settings-ui.js:2230` |
| `grimoire_label` | Kindle Scribe | `napture/settings-ui.js:2234` |
| `grimoire_unlink_desc` | Forget this Kindle. Notebooks stay on the Kindle. | `napture/settings-ui.js:2242` |
| `grimoire_open_shelf` | Open Grimoire | `napture/settings-ui.js:2237` |
| `grimoire_page_title` | Grimoire | `napture/grimoire-ui.js:47` |
| `grimoire_subtitle` | Your Kindle Scribe notebooks, over Wi-Fi | — |
| `grimoire_find` | Find Kindle | `napture/grimoire-ui.js:48` |
| `grimoire_refresh` | Refresh | `napture/grimoire-ui.js:49` |
| `grimoire_unlink` | Unlink | `napture/grimoire-ui.js:50`<br>`napture/settings-ui.js:2241`<br>`napture/settings-ui.js:2244` |
| `grimoire_unlink_confirm` | Unlink {name}? Notebooks stay on the Kindle. | `napture/grimoire-ui.js:51`<br>`napture/settings-ui.js:2724` |
| `grimoire_status_none` | No Kindle linked | `napture/grimoire-ui.js:52`<br>`napture/settings-ui.js:2235`<br>`napture/settings-ui.js:2722` |
| `grimoire_status_linked` | Linked to {name} | `napture/settings-ui.js:2723` |
| `grimoire_searching` | Looking for your Kindle… | `napture/grimoire-ui.js:53` |
| `grimoire_no_devices` | No Kindle found | `napture/grimoire-ui.js:54` |
| `grimoire_pair_btn` | Pair | `napture/grimoire-ui.js:55` |
| `grimoire_pair_hint` | On the Kindle, open Settings > General > Pair a computer, then press Pair. | `napture/grimoire-ui.js:56` |
| `grimoire_pair_again` | Pair again | `napture/grimoire-ui.js:57` |
| `grimoire_repair_notice` | Kindles paired with an earlier version of Napture need to be paired again. | `napture/grimoire-ui.js:58` |
| `grimoire_pair_title` | Compare the number | `napture/grimoire-ui.js:59` |
| `grimoire_pair_with` | Pairing with {name} | `napture/grimoire-ui.js:60` |
| `grimoire_pair_question` | Does the Kindle show the same number? | `napture/grimoire-ui.js:61` |
| `grimoire_pair_revealing` | Waiting for the Kindle to show its number… | `napture/grimoire-ui.js:62` |
| `grimoire_pair_compare` | If the numbers match, press Confirm here and on the Kindle. If they differ, press Cancel on both. | `napture/grimoire-ui.js:63` |
| `grimoire_pair_waiting` | Waiting for Confirm on the Kindle… | `napture/grimoire-ui.js:64` |
| `grimoire_pair_confirm` | Confirm | `napture/grimoire-ui.js:65` |
| `grimoire_error_locked` | Napture cannot open its Kindle pairing keys because the system key store is not available. Unlock it, then restart Napture. | `napture/grimoire-ui.js:113` |
| `grimoire_error_key_unreadable` | Napture cannot open the pairing key for this Kindle. Pair it again. | `napture/grimoire-ui.js:114` |
| `grimoire_error_no_keystore` | Napture pairs only when the system key store can protect the pairing key, and none is available. Unlock or set up the key store, then try again. | `napture/grimoire-ui.js:115` |
| `grimoire_error_basic_text` | The key store on this computer keeps keys without protection (basic_text), so Napture does not pair. Set up the desktop keyring, then restart Napture. | `napture/grimoire-ui.js:116` |
| `grimoire_error_pair_none` | This pairing attempt has ended. Open Pair a computer on the Kindle again, then press Pair. | `napture/grimoire-ui.js:118` |
| `grimoire_forget_on_kindle` | The Kindle could not be reached. Forget this computer on the Kindle too, under Settings > General > Paired computers. | `napture/grimoire-ui.js:102`<br>`napture/settings-ui.js:2725` |
| `grimoire_cancel` | Cancel | `napture/grimoire-ui.js:66` |
| `grimoire_all` | All | `napture/grimoire-ui.js:67` |
| `grimoire_notebooks` | Notebooks | `napture/grimoire-ui.js:68` |
| `grimoire_folders` | Folders | `napture/grimoire-ui.js:69` |
| `grimoire_sort` | Sort | `napture/grimoire-ui.js:70` |
| `grimoire_back` | Back | `napture/grimoire-ui.js:79` |
| `grimoire_folder_empty` | This folder is empty. | `napture/grimoire-ui.js:77` |
| `grimoire_folder_count` | {count} notebooks | `napture/grimoire-ui.js:78` |
| `grimoire_no_notebooks` | No notebooks yet. | `napture/grimoire-ui.js:75` |
| `grimoire_pages` | {count} pages | `napture/grimoire-ui.js:80` |
| `grimoire_offline` | Kindle not reachable | `napture/grimoire-ui.js:81`<br>`napture/grimoire-ui.js:119` |
| `grimoire_stale` | Showing the last copy. The Kindle is not reachable right now. | `napture/grimoire-ui.js:82` |
| `grimoire_loading` | Loading… | `napture/grimoire-ui.js:83` |
| `grimoire_close` | Close | `napture/grimoire-ui.js:84` |
| `grimoire_previous` | Previous | `napture/grimoire-ui.js:85` |
| `grimoire_next` | Next | `napture/grimoire-ui.js:86` |
| `grimoire_step_1` | On the Kindle, turn on Link to Napture in Grimoire, under Settings > General. | `napture/grimoire-ui.js:87` |
| `grimoire_step_2` | Keep both devices on the same Wi-Fi network. | `napture/grimoire-ui.js:88` |
| `grimoire_step_3` | Open Pair a computer on the Kindle, tap Find Kindle here, then compare the number both screens show. | `napture/grimoire-ui.js:89` |
| `grimoire_error_window` | Open the Grimoire shelf from a browser window. | — |
| `grimoire_error_not_linked` | Link a Kindle first. | `napture/grimoire-ui.js:112` |
| `grimoire_error_device_missing` | That Kindle is no longer visible on this network. | `napture/grimoire-ui.js:117` |
| `grimoire_add_pdf` | Add PDF | `napture/grimoire-ui.js:90` |
| `grimoire_live` | Live view | `napture/grimoire-ui.js:91` |
| `grimoire_live_title` | Live view | `napture/grimoire-ui.js:92` |
| `grimoire_live_hint` | The Kindle’s screen, as it draws it, over the link. | `napture/grimoire-ui.js:93` |
| `grimoire_live_starting` | Starting Live view… | `napture/grimoire-ui.js:94` |
| `grimoire_live_waiting` | Allow on the Kindle to start watching | `napture/grimoire-ui.js:95` |
| `grimoire_live_ended` | Live view ended. | — |
| `grimoire_live_asleep` | The Kindle is asleep. | — |
| `grimoire_live_noanswer` | The Kindle did not answer. Check that Grimoire is open on it and Link is on, then try again. | `napture/grimoire-ui.js:96` |
| `grimoire_search` | Search notebooks… | `napture/grimoire-ui.js:74` |
| `grimoire_sort_name` | Name | `napture/grimoire-ui.js:71` |
| `grimoire_sort_recent` | Recently edited | `napture/grimoire-ui.js:72` |
| `grimoire_sort_pages` | Most pages | `napture/grimoire-ui.js:73` |
| `grimoire_cached` | Saved on this computer | `napture/grimoire-ui.js:97` |
| `grimoire_saving` | Saving a local copy… | `napture/grimoire-ui.js:98` |
| `grimoire_no_matches` | No notebooks match. | `napture/grimoire-ui.js:76` |
| `grimoire_sending_pdf` | Sending {name}… | `napture/grimoire-ui.js:99` |
| `grimoire_asking_pdf` | Waiting for the Kindle to accept {name}… | `napture/grimoire-ui.js:100` |
| `grimoire_sent_pdf` | Sent {name}. It appears on the shelf once the Kindle has imported it. | `napture/grimoire-ui.js:101` |
| `grimoire_pdf_too_big` | That PDF is too large to send (64 MB at most). | `napture/grimoire-ui.js:103`<br>`napture/grimoire-ui.js:121` |
| `grimoire_pdf_missing` | That file could not be read. | `napture/grimoire-ui.js:104`<br>`napture/grimoire-ui.js:122` |
| `grimoire_offline_copy` | Offline copy. Showing what is saved on this computer. | `napture/grimoire-ui.js:105` |
| `grimoire_page_missing` | This page is not saved on this computer yet. Open the notebook once while the Kindle is on. | `napture/grimoire-ui.js:106`<br>`napture/grimoire-ui.js:120` |
| `grimoire_page_of` | Page {page} of {total} | `napture/grimoire-ui.js:107` |
| `grimoire_fit` | Fit | — |
| `grimoire_actual` | Actual size | — |
| `grimoire_count` | {shown} of {total} | `napture/grimoire-ui.js:108` |
| `external_protocol_title` | Open another application? | `napture/main.js:1041` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:1042` |
| `external_protocol_detail` | {url} | `napture/main.js:1043` |
| `external_protocol_open` | Open | `napture/main.js:1037` |
| `external_protocol_cancel` | Cancel | `napture/main.js:1037` |
| `napture_logo` | Napture Logo | `napture/main.js:5336`<br>`napture/protocol-handler.js:1135`<br>`napture/renderer/renderer.js:3536` |
| `napture_browser` | Napture Browser | `napture/main.js:5338` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4887` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main/overlays.js:469`<br>`napture/main.js:685`<br>`napture/renderer/renderer.js:2418`<br>`napture/renderer/renderer.js:2967`<br>`napture/renderer/renderer.js:4867`<br>`napture/renderer/renderer.js:4873` |
| `current` | Current | `napture/main/overlays.js:455`<br>`napture/renderer/renderer.js:2955`<br>`napture/renderer/renderer.js:4877` |
| `assigned` | Assigned | `napture/main/overlays.js:454`<br>`napture/renderer/renderer.js:2953` |
| `item` | Item | `napture/main/ipc/context-menu.js:96` |
| `tab` | Tab | `napture/renderer/renderer.js:3255`<br>`napture/renderer/renderer.js:9233` |
| `link` | Link | — |
| `tools` | Tools | — |
| `extension` | Extension | — |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:781`<br>`napture/renderer/bookmarks.js:782`<br>`napture/renderer/bookmarks.js:1336`<br>`napture/renderer/bookmarks.js:1534` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3514` |
| `back` | Back | `napture/main.js:897`<br>`napture/renderer/renderer.js:7658` |
| `forward` | Forward | `napture/main.js:907`<br>`napture/renderer/renderer.js:7659` |
| `reload` | Reload | `napture/main.js:917`<br>`napture/renderer/renderer.js:7660` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:5094`<br>`napture/main.js:5098` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main/overlays.js:375` |
| `show_all_history` | Show all history | `napture/main/overlays.js:431` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | — |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `whats_new_title` | What's new | `napture/main.js:5594` |
| `whats_new_heading` | Updated to Napture {version} | — |
| `whats_new_subtitle` | Here's what changed in this release. | — |
| `whats_new_close` | Close | — |
| `whats_new_got_it` | Got it | — |
| `whats_new_card_title` | Updated Napture! | — |
| `whats_new_card_button` | See what's new | — |
| `whats_new_unavailable` | What's new information isn't available for this version. | — |
| `active_widgets_whats_new` | What's new | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6994`<br>`napture/renderer/renderer.js:6999` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:7509` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:7525` |
| `a_device` | A device | `napture/renderer/renderer.js:7509` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2881`<br>`napture/renderer/renderer.js:3260` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2880` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:3259` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:3262` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:7485` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1505`<br>`napture/renderer/renderer.js:1507` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:9107` |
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
| `play` | Play | `napture/renderer/renderer.js:7212`<br>`napture/renderer/renderer.js:7213`<br>`napture/renderer/renderer.js:7340`<br>`napture/renderer/renderer.js:7341` |
| `pause` | Pause | `napture/renderer/renderer.js:5392`<br>`napture/renderer/renderer.js:7212`<br>`napture/renderer/renderer.js:7213`<br>`napture/renderer/renderer.js:7340`<br>`napture/renderer/renderer.js:7341` |
| `resume` | Resume | `napture/renderer/renderer.js:5392` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:6711` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:6710` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:6715`<br>`napture/renderer/renderer.js:6719`<br>`napture/renderer/renderer.js:6723` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:6714`<br>`napture/renderer/renderer.js:6718`<br>`napture/renderer/renderer.js:6722` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:9067`<br>`napture/renderer/renderer.js:9110` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:9069` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:9071`<br>`napture/renderer/renderer.js:9246` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:9072` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:9213` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3593` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3596` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3599` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3602` |
| `site_information` | Site information | — |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7957`<br>`napture/renderer/renderer.js:7996` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7978` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7979` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7958`<br>`napture/renderer/renderer.js:7997` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:7665`<br>`napture/renderer/renderer.js:8019` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:7666`<br>`napture/renderer/renderer.js:8021` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:7667` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:7661` |
| `toolbar_add_hint` | + Add | — |
| `toolbar_already_in_use` | {name} (Already in use) | — |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | — |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | — |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | — |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | — |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | — |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:7658` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:7659` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:7660` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:7661` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:7662` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:7663` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | — |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:7664` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:7665` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:7666` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:7667` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:7627` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:714` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:745` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:749` |
| `copy_link_address` | Copy link address | `napture/main.js:753` |
| `copy_clean_link` | Copy clean link | `napture/main.js:765` |
| `paste_and_go` | Paste and Go | `napture/main.js:640` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:781` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:785` |
| `save_image_as` | Save image as... | `napture/main.js:789` |
| `copy_image` | Copy image | `napture/main.js:801`<br>`napture/main.js:858` |
| `copy_image_address` | Copy image address | `napture/main.js:824` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:840` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:844` |
| `copy_video_address` | Copy video address | `napture/main.js:881` |
| `save_as` | Save as... | `napture/main.js:928` |
| `print` | Print... | `napture/main.js:940` |
| `view_page_source` | View page source | `napture/main.js:954` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1265` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1266` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1267`<br>`napture/renderer/bookmarks.js:1279` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1268`<br>`napture/renderer/bookmarks.js:1282` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1271`<br>`napture/renderer/bookmarks.js:1886`<br>`napture/renderer/bookmarks.js:2071`<br>`napture/renderer/bookmarks.js:2166` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1272` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1277` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1281` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1300` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1300` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1306` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1306` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1313` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1314` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1317` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1333`<br>`napture/renderer/bookmarks.js:1502` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1339`<br>`napture/renderer/bookmarks.js:1545` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1357` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:1070` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:158`<br>`napture/renderer/bookmarks.js:289`<br>`napture/renderer/bookmarks.js:1088`<br>`napture/renderer/bookmarks.js:1091` |
| `folder` | Folder | `napture/renderer/bookmarks.js:148`<br>`napture/renderer/bookmarks.js:1587` |
| `import_what_label` | What to import | `napture/settings-ui.js:2035` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2036` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2039` |
| `data_history` | History | `napture/settings-ui.js:2040` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2041` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2047` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2049` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2053` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2054` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2056` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2060` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2061` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2063` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2067` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2068` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2070` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2074` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2075` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2077` |
| `search_engine_google` | Google | `napture/settings-ui.js:2092` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2093` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2094` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2095` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2096` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2133` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2134` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2137` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2138` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2139` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2181` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2182` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2185` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2186` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2187` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2216` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2217` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2221` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2298` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2377` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2482` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2497` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2510` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2511` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2527` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2537` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2538` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2539` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2540` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2541` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2542` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2543` |
| `alpha_badge` | Alpha | — |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2585` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2556` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2557` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2558` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2559` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2560` |
| `inspect_element` | Inspect Element | `napture/main.js:968` |
| `menu_edit` | Edit | `napture/main.js:8083` |
| `menu_view` | View | `napture/main.js:8097` |
| `menu_window` | Window | `napture/main.js:8111` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main/overlays.js:478`<br>`napture/renderer/bookmarks.js:1298`<br>`napture/renderer/renderer.js:2979`<br>`napture/renderer/renderer.js:4883` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:5151` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `reader_mode` | Reader Mode | `napture/main/ipc/page-actions.js:172` |
| `exit_reader_mode` | Exit Reader Mode | — |
| `reader_mode_exit` | Exit reader mode | `napture/main/ipc/page-actions.js:173` |
| `reader_mode_by` | By {author} | `napture/main/ipc/page-actions.js:174` |
| `reader_mode_reading_time` | {minutes} min read | `napture/main/ipc/page-actions.js:175` |
| `reader_mode_unavailable` | Reader Mode is not available for this page. | `napture/renderer/renderer.js:2775` |
| `reader_mode_failed` | Could not open Reader Mode. | `napture/renderer/renderer.js:2774`<br>`napture/renderer/renderer.js:2783` |
| `reader_mode_font_size` | Font size | `napture/main/ipc/page-actions.js:176` |
| `reader_mode_font_smaller` | Smaller text | `napture/main/ipc/page-actions.js:177` |
| `reader_mode_font_larger` | Larger text | `napture/main/ipc/page-actions.js:178` |
| `reader_mode_theme` | Reader theme | `napture/main/ipc/page-actions.js:179` |
| `reader_mode_theme_auto` | Auto | `napture/main/ipc/page-actions.js:180` |
| `reader_mode_theme_light` | Light | `napture/main/ipc/page-actions.js:181` |
| `reader_mode_theme_sepia` | Sepia | `napture/main/ipc/page-actions.js:182` |
| `reader_mode_theme_dark` | Dark | `napture/main/ipc/page-actions.js:183` |
| `permission_wants_to` | wants to | `napture/main/overlays.js:1333` |
| `permission_show_notifications` | Show notifications | `napture/main/overlays.js:1310` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main/overlays.js:1304` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main/overlays.js:1307` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main/overlays.js:1303` |
| `permission_know_location` | Know your location | `napture/main/overlays.js:1311` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main/overlays.js:1312` |
| `permission_use_bluetooth` | Use your Bluetooth devices | `napture/main/overlays.js:1313` |
| `permission_play_protected_content` | Play protected content | `napture/main/overlays.js:1314` |
| `permission_use_nfc` | Use NFC | `napture/main/overlays.js:1315` |
| `permission_share_screen_label` | Share your screen | `napture/main/overlays.js:1309` |
| `permission_share_your_screen` | Share your screen | `napture/main/overlays.js:1346` |
| `permission_share_napture_tab` | Share a Napture tab | `napture/main/overlays.js:1347` |
| `permission_select_tab` | Choose a tab | `napture/main/overlays.js:1348` |
| `permission_no_shareable_tabs` | No other tabs to share | `napture/main/overlays.js:1349` |
| `permission_cancel` | Cancel | `napture/main/overlays.js:1350` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main/overlays.js:1336` |
| `permission_allow_once` | Allow this time | `napture/main/overlays.js:1337` |
| `permission_never_allow` | Never allow | `napture/main/overlays.js:1338` |
| `permission_block` | Block | `napture/main/overlays.js:1335` |
| `permission_allow` | Allow | `napture/main/overlays.js:1334` |
| `permission_preview` | Preview | `napture/main/overlays.js:1339` |
| `permission_stop_preview` | Stop preview | `napture/main/overlays.js:1340` |
| `permission_system_default` | System default | `napture/main/overlays.js:1341` |
| `permission_camera` | Camera | `napture/main/overlays.js:1342` |
| `permission_microphone` | Microphone | `napture/main/overlays.js:1343` |
| `permission_device` | Device | `napture/main/overlays.js:1344` |
| `permission_prompt_close` | Close | `napture/main/overlays.js:1345` |
| `permissions_menu` | Permissions | — |
| `permission_blocked` | Blocked | `napture/renderer/renderer.js:2470` |
| `permission_allowed` | Allowed | — |
| `permission_ask` | Ask | — |
| `permission_ask_again` | Ask every time | — |
| `permission_blocked_badges` | Blocked permissions | — |
| `permission_blocked_badge` | {permission} blocked | `napture/renderer/renderer.js:2460` |
| `permission_updated` | Permissions updated for this site. | `napture/renderer/renderer.js:2606` |
| `permission_update_failed` | Could not update permissions. Try again. | `napture/renderer/renderer.js:2598`<br>`napture/renderer/renderer.js:2610` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:78` |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1783` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:306` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:117` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:127` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:130` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:132` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:426` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:437` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:404` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:570` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:62` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:63` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:64` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:65` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:66` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:69` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:617` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:608` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:609` |
| `view_by_date` | By date | `napture/downloads-ui.js:580`<br>`napture/history-ui.js:633` |
| `view_by_group` | By group | `napture/history-ui.js:634` |
| `view_by_type` | By type | `napture/downloads-ui.js:581` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:588`<br>`napture/history-ui.js:641` |
| `download` | Download | `napture/main/overlays.js:332`<br>`napture/renderer/renderer.js:8543` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8553` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8553` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8550` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8579` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:5336` |
| `unknown_size` | Unknown size | `napture/main/ipc/media.js:289`<br>`napture/main.js:8561` |
| `select_download_location` | Select Download Location | `napture/main/ipc/preferences.js:341` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main/ipc/media.js:379` |
| `download_failed` | The download failed. | `napture/main/ipc/media.js:364` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:5553` |
| `status_done` | Done | `napture/main/overlays.js:333` |
| `status_downloading` | Downloading | `napture/main/overlays.js:337` |
| `status_downloading_dots` | Downloading... | `napture/main.js:8591`<br>`napture/renderer/renderer.js:5313`<br>`napture/renderer/renderer.js:5494`<br>`napture/renderer/renderer.js:6974`<br>`napture/renderer/renderer.js:8548` |
| `status_failed` | Failed | `napture/main/ipc/media.js:314`<br>`napture/main/ipc/media.js:363`<br>`napture/main/overlays.js:335` |
| `status_cancelled` | Cancelled | `napture/main/ipc/downloads.js:84`<br>`napture/main/ipc/downloads.js:101`<br>`napture/main/ipc/media.js:356`<br>`napture/main/overlays.js:339`<br>`napture/main.js:8646` |
| `status_paused` | Paused | `napture/main/ipc/downloads.js:49`<br>`napture/main.js:8614`<br>`napture/renderer/renderer.js:5312` |
| `status_resuming` | Resuming... | `napture/main/ipc/downloads.js:64` |
| `status_interrupted` | Interrupted | `napture/main.js:8651` |
| `status_just_now` | Just now | `napture/main/ipc/media.js:335`<br>`napture/main.js:8633` |
| `status_starting` | Starting… | `napture/main/ipc/media.js:290` |
| `status_calculating` | Calculating... | `napture/main.js:7479` |
| `status_finishing` | Finishing... | `napture/main.js:7482` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:7484` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:7485` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:7486` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main/ipc/media.js:282` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main/ipc/media.js:315`<br>`napture/main/ipc/media.js:318` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main/ipc/media.js:319` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:5552` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2759` |
| `media_file` | Media file | `napture/renderer/renderer.js:5559` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:5560` |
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
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:65` |
| `history_updated` | History updated. | `napture/history-ui.js:669` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:6084` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:6085` |
| `history_older` | Older | `napture/renderer/renderer.js:6086` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8672` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8681` |
| `no_recent_downloads` | No recent downloads | `napture/main/overlays.js:328`<br>`napture/renderer/renderer.js:5357`<br>`napture/renderer/renderer.js:8534` |
| `no_recent_history` | No recent history | `napture/main/overlays.js:384` |
| `history_item` | History Item | `napture/main/overlays.js:388` |
| `clear_recent_history` | Clear recent history | `napture/main/overlays.js:441` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:627`<br>`napture/history-ui.js:679` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:631`<br>`napture/history-ui.js:683` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:635`<br>`napture/history-ui.js:687` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:639`<br>`napture/history-ui.js:691` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main/ipc/import.js:33` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main/ipc/import.js:36` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main/ipc/import.js:37` |
| `filter_json_files` | JSON Files (*.json) | `napture/main/ipc/import.js:38` |
| `filter_all_files` | All Files (*.*) | `napture/main/ipc/import.js:39` |
| `file_does_not_exist` | File does not exist | `napture/main/ipc/import.js:49` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main/ipc/import.js:70` |
| `import_completed` | Import Completed | `napture/main/ipc/import.js:79`<br>`napture/main/ipc/import.js:588` |
| `import_finished` | Import Finished | `napture/main/ipc/import.js:588` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main/ipc/import.js:80` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main/ipc/import.js:581` |
| `import_count_history` | {count} history items | `napture/main/ipc/import.js:582` |
| `import_count_cookies` | {count} cookies | `napture/main/ipc/import.js:583` |
| `import_summary` | Successfully imported {items}! | `napture/main/ipc/import.js:585` |
| `import_no_data` | No matching data found to import. | `napture/main/ipc/import.js:586` |
| `update_dialog_title` | Napture update | `napture/main/updater.js:554` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main/updater.js:555` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main/updater.js:556` |
| `copy_command` | Copy command | `napture/main/updater.js:557` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6977` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6980` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6989` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:7004` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2890` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1303` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1319` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1326` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1333` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1333` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1333` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1338` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1340` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1343` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1343` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1140` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1148` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:5339` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:5342` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:5347` |
| `about_architecture` | Architecture | `napture/main.js:5351` |
| `about_platform` | Platform | `napture/main.js:5355` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:5359` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:5360` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:4996`<br>`napture/main.js:5216` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1164` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1271` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:5090`<br>`napture/protocol-handler.js:1274` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:5113`<br>`napture/protocol-handler.js:1282` |
| `shortcuts_category_view` | View Controls | `napture/main.js:5144` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:5093`<br>`napture/protocol-handler.js:1276` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:5101` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:5105`<br>`napture/protocol-handler.js:1278` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:5120`<br>`napture/protocol-handler.js:1285` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:5124`<br>`napture/protocol-handler.js:1286` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:5128`<br>`napture/protocol-handler.js:1287` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:5132` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:5136` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:5147` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:410`<br>`napture/protocol-handler.js:417` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:420`<br>`napture/protocol-handler.js:427` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:421` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:428` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:430` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:431` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:433` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:434` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:436` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:437` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:439` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:440` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:442` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:443` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:445` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:446` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:448` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:574` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:575` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:576` |
| `error_site_unreachable` | Site Unreachable | — |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:773` |

## Cute Engwish — `cute`

612 strings are missing.

| Key | English | Used in |
| --- | --- | --- |
| `nav_grimoire` | Grimoire | `napture/settings-ui.js:318` |
| `sec_grimoire` | Grimoire | `napture/settings-ui.js:2230` |
| `grimoire_label` | Kindle Scribe | `napture/settings-ui.js:2234` |
| `grimoire_unlink_desc` | Forget this Kindle. Notebooks stay on the Kindle. | `napture/settings-ui.js:2242` |
| `grimoire_open_shelf` | Open Grimoire | `napture/settings-ui.js:2237` |
| `grimoire_page_title` | Grimoire | `napture/grimoire-ui.js:47` |
| `grimoire_subtitle` | Your Kindle Scribe notebooks, over Wi-Fi | — |
| `grimoire_find` | Find Kindle | `napture/grimoire-ui.js:48` |
| `grimoire_refresh` | Refresh | `napture/grimoire-ui.js:49` |
| `grimoire_unlink` | Unlink | `napture/grimoire-ui.js:50`<br>`napture/settings-ui.js:2241`<br>`napture/settings-ui.js:2244` |
| `grimoire_unlink_confirm` | Unlink {name}? Notebooks stay on the Kindle. | `napture/grimoire-ui.js:51`<br>`napture/settings-ui.js:2724` |
| `grimoire_status_none` | No Kindle linked | `napture/grimoire-ui.js:52`<br>`napture/settings-ui.js:2235`<br>`napture/settings-ui.js:2722` |
| `grimoire_status_linked` | Linked to {name} | `napture/settings-ui.js:2723` |
| `grimoire_searching` | Looking for your Kindle… | `napture/grimoire-ui.js:53` |
| `grimoire_no_devices` | No Kindle found | `napture/grimoire-ui.js:54` |
| `grimoire_pair_btn` | Pair | `napture/grimoire-ui.js:55` |
| `grimoire_pair_hint` | On the Kindle, open Settings > General > Pair a computer, then press Pair. | `napture/grimoire-ui.js:56` |
| `grimoire_pair_again` | Pair again | `napture/grimoire-ui.js:57` |
| `grimoire_repair_notice` | Kindles paired with an earlier version of Napture need to be paired again. | `napture/grimoire-ui.js:58` |
| `grimoire_pair_title` | Compare the number | `napture/grimoire-ui.js:59` |
| `grimoire_pair_with` | Pairing with {name} | `napture/grimoire-ui.js:60` |
| `grimoire_pair_question` | Does the Kindle show the same number? | `napture/grimoire-ui.js:61` |
| `grimoire_pair_revealing` | Waiting for the Kindle to show its number… | `napture/grimoire-ui.js:62` |
| `grimoire_pair_compare` | If the numbers match, press Confirm here and on the Kindle. If they differ, press Cancel on both. | `napture/grimoire-ui.js:63` |
| `grimoire_pair_waiting` | Waiting for Confirm on the Kindle… | `napture/grimoire-ui.js:64` |
| `grimoire_pair_confirm` | Confirm | `napture/grimoire-ui.js:65` |
| `grimoire_error_locked` | Napture cannot open its Kindle pairing keys because the system key store is not available. Unlock it, then restart Napture. | `napture/grimoire-ui.js:113` |
| `grimoire_error_key_unreadable` | Napture cannot open the pairing key for this Kindle. Pair it again. | `napture/grimoire-ui.js:114` |
| `grimoire_error_no_keystore` | Napture pairs only when the system key store can protect the pairing key, and none is available. Unlock or set up the key store, then try again. | `napture/grimoire-ui.js:115` |
| `grimoire_error_basic_text` | The key store on this computer keeps keys without protection (basic_text), so Napture does not pair. Set up the desktop keyring, then restart Napture. | `napture/grimoire-ui.js:116` |
| `grimoire_error_pair_none` | This pairing attempt has ended. Open Pair a computer on the Kindle again, then press Pair. | `napture/grimoire-ui.js:118` |
| `grimoire_forget_on_kindle` | The Kindle could not be reached. Forget this computer on the Kindle too, under Settings > General > Paired computers. | `napture/grimoire-ui.js:102`<br>`napture/settings-ui.js:2725` |
| `grimoire_cancel` | Cancel | `napture/grimoire-ui.js:66` |
| `grimoire_all` | All | `napture/grimoire-ui.js:67` |
| `grimoire_notebooks` | Notebooks | `napture/grimoire-ui.js:68` |
| `grimoire_folders` | Folders | `napture/grimoire-ui.js:69` |
| `grimoire_sort` | Sort | `napture/grimoire-ui.js:70` |
| `grimoire_back` | Back | `napture/grimoire-ui.js:79` |
| `grimoire_folder_empty` | This folder is empty. | `napture/grimoire-ui.js:77` |
| `grimoire_folder_count` | {count} notebooks | `napture/grimoire-ui.js:78` |
| `grimoire_no_notebooks` | No notebooks yet. | `napture/grimoire-ui.js:75` |
| `grimoire_pages` | {count} pages | `napture/grimoire-ui.js:80` |
| `grimoire_offline` | Kindle not reachable | `napture/grimoire-ui.js:81`<br>`napture/grimoire-ui.js:119` |
| `grimoire_stale` | Showing the last copy. The Kindle is not reachable right now. | `napture/grimoire-ui.js:82` |
| `grimoire_loading` | Loading… | `napture/grimoire-ui.js:83` |
| `grimoire_close` | Close | `napture/grimoire-ui.js:84` |
| `grimoire_previous` | Previous | `napture/grimoire-ui.js:85` |
| `grimoire_next` | Next | `napture/grimoire-ui.js:86` |
| `grimoire_step_1` | On the Kindle, turn on Link to Napture in Grimoire, under Settings > General. | `napture/grimoire-ui.js:87` |
| `grimoire_step_2` | Keep both devices on the same Wi-Fi network. | `napture/grimoire-ui.js:88` |
| `grimoire_step_3` | Open Pair a computer on the Kindle, tap Find Kindle here, then compare the number both screens show. | `napture/grimoire-ui.js:89` |
| `grimoire_error_window` | Open the Grimoire shelf from a browser window. | — |
| `grimoire_error_not_linked` | Link a Kindle first. | `napture/grimoire-ui.js:112` |
| `grimoire_error_device_missing` | That Kindle is no longer visible on this network. | `napture/grimoire-ui.js:117` |
| `grimoire_add_pdf` | Add PDF | `napture/grimoire-ui.js:90` |
| `grimoire_live` | Live view | `napture/grimoire-ui.js:91` |
| `grimoire_live_title` | Live view | `napture/grimoire-ui.js:92` |
| `grimoire_live_hint` | The Kindle’s screen, as it draws it, over the link. | `napture/grimoire-ui.js:93` |
| `grimoire_live_starting` | Starting Live view… | `napture/grimoire-ui.js:94` |
| `grimoire_live_waiting` | Allow on the Kindle to start watching | `napture/grimoire-ui.js:95` |
| `grimoire_live_ended` | Live view ended. | — |
| `grimoire_live_asleep` | The Kindle is asleep. | — |
| `grimoire_live_noanswer` | The Kindle did not answer. Check that Grimoire is open on it and Link is on, then try again. | `napture/grimoire-ui.js:96` |
| `grimoire_search` | Search notebooks… | `napture/grimoire-ui.js:74` |
| `grimoire_sort_name` | Name | `napture/grimoire-ui.js:71` |
| `grimoire_sort_recent` | Recently edited | `napture/grimoire-ui.js:72` |
| `grimoire_sort_pages` | Most pages | `napture/grimoire-ui.js:73` |
| `grimoire_cached` | Saved on this computer | `napture/grimoire-ui.js:97` |
| `grimoire_saving` | Saving a local copy… | `napture/grimoire-ui.js:98` |
| `grimoire_no_matches` | No notebooks match. | `napture/grimoire-ui.js:76` |
| `grimoire_sending_pdf` | Sending {name}… | `napture/grimoire-ui.js:99` |
| `grimoire_asking_pdf` | Waiting for the Kindle to accept {name}… | `napture/grimoire-ui.js:100` |
| `grimoire_sent_pdf` | Sent {name}. It appears on the shelf once the Kindle has imported it. | `napture/grimoire-ui.js:101` |
| `grimoire_pdf_too_big` | That PDF is too large to send (64 MB at most). | `napture/grimoire-ui.js:103`<br>`napture/grimoire-ui.js:121` |
| `grimoire_pdf_missing` | That file could not be read. | `napture/grimoire-ui.js:104`<br>`napture/grimoire-ui.js:122` |
| `grimoire_offline_copy` | Offline copy. Showing what is saved on this computer. | `napture/grimoire-ui.js:105` |
| `grimoire_page_missing` | This page is not saved on this computer yet. Open the notebook once while the Kindle is on. | `napture/grimoire-ui.js:106`<br>`napture/grimoire-ui.js:120` |
| `grimoire_page_of` | Page {page} of {total} | `napture/grimoire-ui.js:107` |
| `grimoire_fit` | Fit | — |
| `grimoire_actual` | Actual size | — |
| `grimoire_count` | {shown} of {total} | `napture/grimoire-ui.js:108` |
| `external_protocol_title` | Open another application? | `napture/main.js:1041` |
| `external_protocol_message` | Open this link in the application that handles {scheme} links? | `napture/main.js:1042` |
| `external_protocol_detail` | {url} | `napture/main.js:1043` |
| `external_protocol_open` | Open | `napture/main.js:1037` |
| `external_protocol_cancel` | Cancel | `napture/main.js:1037` |
| `napture_logo` | Napture Logo | `napture/main.js:5336`<br>`napture/protocol-handler.js:1135`<br>`napture/renderer/renderer.js:3536` |
| `napture_browser` | Napture Browser | `napture/main.js:5338` |
| `new_container_tab` | New Container Tab | `napture/renderer/renderer.js:4887` |
| `container_label` | Container | — |
| `choose_container` | Choose a container | — |
| `no_container` | No Container | `napture/main/overlays.js:469`<br>`napture/main.js:685`<br>`napture/renderer/renderer.js:2418`<br>`napture/renderer/renderer.js:2967`<br>`napture/renderer/renderer.js:4867`<br>`napture/renderer/renderer.js:4873` |
| `current` | Current | `napture/main/overlays.js:455`<br>`napture/renderer/renderer.js:2955`<br>`napture/renderer/renderer.js:4877` |
| `assigned` | Assigned | `napture/main/overlays.js:454`<br>`napture/renderer/renderer.js:2953` |
| `item` | Item | `napture/main/ipc/context-menu.js:96` |
| `tab` | Tab | `napture/renderer/renderer.js:3255`<br>`napture/renderer/renderer.js:9233` |
| `link` | Link | — |
| `tools` | Tools | — |
| `extension` | Extension | — |
| `bookmarks` | Bookmarks | `napture/renderer/bookmarks.js:781`<br>`napture/renderer/bookmarks.js:782`<br>`napture/renderer/bookmarks.js:1336`<br>`napture/renderer/bookmarks.js:1534` |
| `page_actions` | Page actions | — |
| `more_options` | More options | — |
| `close_tab` | Close tab | `napture/renderer/renderer.js:3514` |
| `back` | Back | `napture/main.js:897`<br>`napture/renderer/renderer.js:7658` |
| `forward` | Forward | `napture/main.js:907`<br>`napture/renderer/renderer.js:7659` |
| `reload` | Reload | `napture/main.js:917`<br>`napture/renderer/renderer.js:7660` |
| `on` | On | — |
| `off` | Off | — |
| `or` | or | `napture/main.js:5094`<br>`napture/main.js:5098` |
| `search_history_short` | Search history... | — |
| `show_all_downloads` | Show all downloads | `napture/main/overlays.js:375` |
| `show_all_history` | Show all history | `napture/main/overlays.js:431` |
| `open_full_history` | Open Full Screen History | — |
| `full_screen_history` | Full Screen History | — |
| `recent_downloads` | Recent Downloads | — |
| `recent_download_history` | Recent download history | — |
| `resize_sidebar` | Resize sidebar | — |
| `resize_sidebar_tip` | Drag to resize sidebar (double-click to reset) | — |
| `new_version_available` | New Version Available | — |
| `whats_new_title` | What's new | `napture/main.js:5594` |
| `whats_new_heading` | Updated to Napture {version} | — |
| `whats_new_subtitle` | Here's what changed in this release. | — |
| `whats_new_close` | Close | — |
| `whats_new_got_it` | Got it | — |
| `whats_new_card_title` | Updated Napture! | — |
| `whats_new_card_button` | See what's new | — |
| `whats_new_unavailable` | What's new information isn't available for this version. | — |
| `active_widgets_whats_new` | What's new | — |
| `install_and_update` | Install and Update | `napture/renderer/renderer.js:6994`<br>`napture/renderer/renderer.js:6999` |
| `sync_event` | Sync Event | — |
| `sync_device_joined` | {device} has been added to the group | `napture/renderer/renderer.js:7509` |
| `sync_device_left` | A device left the sync group | `napture/renderer/renderer.js:7525` |
| `a_device` | A device | `napture/renderer/renderer.js:7509` |
| `container_badge_label` | {name} Container | `napture/renderer/renderer.js:2881`<br>`napture/renderer/renderer.js:3260` |
| `container_badge_tip` | {name} Container — click to move this tab | `napture/renderer/renderer.js:2880` |
| `container_sleeping_tip` | {name} Container — sleeping (click to wake) | `napture/renderer/renderer.js:3259` |
| `sleeping_tab_tip` | Sleeping tab (click to wake) | `napture/renderer/renderer.js:3262` |
| `pinned_site` | Pinned Site | `napture/renderer/renderer.js:7485` |
| `return_to_pinned_page` | Return to pinned page | `napture/renderer/renderer.js:1505`<br>`napture/renderer/renderer.js:1507` |
| `bookmarked_tab` | Bookmarked tab | `napture/renderer/renderer.js:9107` |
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
| `play` | Play | `napture/renderer/renderer.js:7212`<br>`napture/renderer/renderer.js:7213`<br>`napture/renderer/renderer.js:7340`<br>`napture/renderer/renderer.js:7341` |
| `pause` | Pause | `napture/renderer/renderer.js:5392`<br>`napture/renderer/renderer.js:7212`<br>`napture/renderer/renderer.js:7213`<br>`napture/renderer/renderer.js:7340`<br>`napture/renderer/renderer.js:7341` |
| `resume` | Resume | `napture/renderer/renderer.js:5392` |
| `volume_unmute` | Unmute | `napture/renderer/renderer.js:6711` |
| `volume_unmute_tip` | Unmute (Click to unmute, scroll to adjust volume) | `napture/renderer/renderer.js:6710` |
| `volume_level` | Volume: {percent}% | `napture/renderer/renderer.js:6715`<br>`napture/renderer/renderer.js:6719`<br>`napture/renderer/renderer.js:6723` |
| `volume_level_tip` | Volume: {percent}% (Click to mute, scroll to adjust) | `napture/renderer/renderer.js:6714`<br>`napture/renderer/renderer.js:6718`<br>`napture/renderer/renderer.js:6722` |
| `remote_tab_open_elsewhere` | This tab is open in another window | `napture/renderer/renderer.js:9067`<br>`napture/renderer/renderer.js:9110` |
| `remote_tab_desc` | This tab is focused on another window. Move it here to keep working in this window. | `napture/renderer/renderer.js:9069` |
| `remote_tab_focus` | Focus here | `napture/renderer/renderer.js:9071`<br>`napture/renderer/renderer.js:9246` |
| `remote_tab_stay` | Stay here | `napture/renderer/renderer.js:9072` |
| `remote_tab_focusing` | Focusing... | `napture/renderer/renderer.js:9213` |
| `security_secure_https` | Connection is secure (HTTPS) | `napture/renderer/renderer.js:3593` |
| `security_system_page` | Napture System Page | `napture/renderer/renderer.js:3596` |
| `security_local_file` | Local System File | `napture/renderer/renderer.js:3599` |
| `security_not_secure_http` | Connection is not secure (HTTP) | `napture/renderer/renderer.js:3602` |
| `site_information` | Site information | — |
| `customizer_workspace_title` | Drag items into the toolbar, or click to add. | — |
| `customizer_workspace_subtitle` | Drag to reorder slots on the top bar • Drag down into the palette to remove • Click "+ Add" to insert immediately. | — |
| `add_custom_link` | Add Custom Link | `napture/renderer/renderer.js:7957`<br>`napture/renderer/renderer.js:7996` |
| `edit_custom_site` | Edit Custom Site | `napture/renderer/renderer.js:7978` |
| `save_changes` | Save Changes | `napture/renderer/renderer.js:7979` |
| `close_dialog` | Close dialog | — |
| `button_title_optional` | Button Title (optional) | — |
| `button_title_placeholder` | e.g. GitHub, YouTube, Reddit | — |
| `website_url` | Website URL | — |
| `website_url_placeholder` | https://example.com | — |
| `add_link` | Add Link | `napture/renderer/renderer.js:7958`<br>`napture/renderer/renderer.js:7997` |
| `flexible_space` | Flexible Space | `napture/renderer/renderer.js:7665`<br>`napture/renderer/renderer.js:8019` |
| `fixed_separator` | Fixed Separator | `napture/renderer/renderer.js:7666`<br>`napture/renderer/renderer.js:8021` |
| `custom_link` | Custom Link | `napture/renderer/renderer.js:7667` |
| `toolbar_home` | Home | `napture/renderer/renderer.js:7661` |
| `toolbar_add_hint` | + Add | — |
| `toolbar_already_in_use` | {name} (Already in use) | — |
| `toolbar_palette_tip` | {name} (Drag to toolbar/sidebar or click to add) | — |
| `toolbar_drag_tip` | Drag to reorder or drag down to remove | — |
| `toolbar_resize_tip` | Drag to resize link bar width (Double-click to reset) | — |
| `sidebar_drag_tip` | Drag to reorder, drag to top bar, or drag to palette to remove | — |
| `sidebar_slot_tip` | Available sidebar button slot (max 3 buttons) | — |
| `toolbar_desc_back` | Navigate backward | `napture/renderer/renderer.js:7658` |
| `toolbar_desc_forward` | Navigate forward | `napture/renderer/renderer.js:7659` |
| `toolbar_desc_reload` | Refresh page | `napture/renderer/renderer.js:7660` |
| `toolbar_desc_home` | Open home page | `napture/renderer/renderer.js:7661` |
| `toolbar_desc_downloads` | Recent downloads popup | `napture/renderer/renderer.js:7662` |
| `toolbar_desc_history` | Browsing history popup | `napture/renderer/renderer.js:7663` |
| `toolbar_desc_bookmarks` | Toggle bookmarks sidebar | — |
| `toolbar_desc_new_tab` | Open new tab | `napture/renderer/renderer.js:7664` |
| `toolbar_desc_flexible_space` | Expanding spacer block | `napture/renderer/renderer.js:7665` |
| `toolbar_desc_separator` | Divider line gap | `napture/renderer/renderer.js:7666` |
| `toolbar_desc_custom_link` | Web shortcut button | `napture/renderer/renderer.js:7667` |
| `toolbar_desc_extension` | Extension action button | `napture/renderer/renderer.js:7627` |
| `search_google_for` | Search Google for "{query}" | `napture/main.js:714` |
| `open_link_new_tab` | Open link in new tab | `napture/main.js:745` |
| `open_link_container_tab` | Open link in container tab | `napture/main.js:749` |
| `copy_link_address` | Copy link address | `napture/main.js:753` |
| `copy_clean_link` | Copy clean link | `napture/main.js:765` |
| `paste_and_go` | Paste and Go | `napture/main.js:640` |
| `open_image_new_tab` | Open image in new tab | `napture/main.js:781` |
| `open_image_container_tab` | Open image in container tab | `napture/main.js:785` |
| `save_image_as` | Save image as... | `napture/main.js:789` |
| `copy_image` | Copy image | `napture/main.js:801`<br>`napture/main.js:858` |
| `copy_image_address` | Copy image address | `napture/main.js:824` |
| `open_video_new_tab` | Open video in new tab | `napture/main.js:840` |
| `save_video_frame_as` | Save video frame as... | `napture/main.js:844` |
| `copy_video_address` | Copy video address | `napture/main.js:881` |
| `save_as` | Save as... | `napture/main.js:928` |
| `print` | Print... | `napture/main.js:940` |
| `view_page_source` | View page source | `napture/main.js:954` |
| `view_page_source_title` | View Page Source | — |
| `bookmark_new_nested_folder` | New Nested Folder... | `napture/renderer/bookmarks.js:1265` |
| `copy_all_links` | Copy All Links | `napture/renderer/bookmarks.js:1266` |
| `rename_ellipsis` | Rename... | `napture/renderer/bookmarks.js:1267`<br>`napture/renderer/bookmarks.js:1279` |
| `duplicate` | Duplicate | `napture/renderer/bookmarks.js:1268`<br>`napture/renderer/bookmarks.js:1282` |
| `new_folder` | New Folder | `napture/renderer/bookmarks.js:1271`<br>`napture/renderer/bookmarks.js:1886`<br>`napture/renderer/bookmarks.js:2071`<br>`napture/renderer/bookmarks.js:2166` |
| `import_bookmarks_ellipsis` | Import Bookmarks... | `napture/renderer/bookmarks.js:1272` |
| `copy_link` | Copy Link | `napture/renderer/bookmarks.js:1277` |
| `toggle_mute` | Toggle Mute | `napture/renderer/bookmarks.js:1281` |
| `reopen_in_container` | Reopen in Container | `napture/renderer/bookmarks.js:1300` |
| `open_in_container_tab` | Open in Container Tab | `napture/renderer/bookmarks.js:1300` |
| `reopen_in_container_ellipsis` | Reopen in Container… | `napture/renderer/bookmarks.js:1306` |
| `open_in_container_tab_ellipsis` | Open in Container Tab… | `napture/renderer/bookmarks.js:1306` |
| `close_tab_title` | Close Tab | `napture/renderer/bookmarks.js:1313` |
| `close_other_tabs` | Close Other Tabs | `napture/renderer/bookmarks.js:1314` |
| `unpin` | Unpin | `napture/renderer/bookmarks.js:1317` |
| `pinned` | Pinned | `napture/renderer/bookmarks.js:1333`<br>`napture/renderer/bookmarks.js:1502` |
| `tabs` | Tabs | `napture/renderer/bookmarks.js:1339`<br>`napture/renderer/bookmarks.js:1545` |
| `move_to` | Move to | `napture/renderer/bookmarks.js:1357` |
| `revert_to_bookmarked_page` | Revert to bookmarked page | `napture/renderer/bookmarks.js:1070` |
| `bookmark` | Bookmark | `napture/renderer/bookmarks.js:158`<br>`napture/renderer/bookmarks.js:289`<br>`napture/renderer/bookmarks.js:1088`<br>`napture/renderer/bookmarks.js:1091` |
| `folder` | Folder | `napture/renderer/bookmarks.js:148`<br>`napture/renderer/bookmarks.js:1587` |
| `import_what_label` | What to import | `napture/settings-ui.js:2035` |
| `import_what_desc` | Pick which data the browser import buttons below copy over. Importing a bookmark file always imports bookmarks only. | `napture/settings-ui.js:2036` |
| `data_bookmarks` | Bookmarks | `napture/settings-ui.js:2039` |
| `data_history` | History | `napture/settings-ui.js:2040` |
| `data_cookies` | Cookies | `napture/settings-ui.js:2041` |
| `import_file_desc` | Import exported HTML or JSON bookmark files from Chrome, Firefox, Safari, Edge, or Brave | `napture/settings-ui.js:2047` |
| `choose_file` | Choose File... | `napture/settings-ui.js:2049` |
| `auto_import_label` | Auto-Detect & Import Installed Browsers | `napture/settings-ui.js:2053` |
| `auto_import_desc` | Automatically scan and import the selected data types from all installed browsers on this machine | `napture/settings-ui.js:2054` |
| `auto_import_all` | Auto-Import All | `napture/settings-ui.js:2056` |
| `browser_chrome` | Google Chrome | `napture/settings-ui.js:2060` |
| `browser_chrome_desc` | Import the selected data from Google Chrome & Chromium profiles | `napture/settings-ui.js:2061` |
| `import_from_chrome` | Import from Chrome | `napture/settings-ui.js:2063` |
| `browser_edge` | Microsoft Edge | `napture/settings-ui.js:2067` |
| `browser_edge_desc` | Import the selected data from Edge | `napture/settings-ui.js:2068` |
| `import_from_edge` | Import from Edge | `napture/settings-ui.js:2070` |
| `browser_firefox` | Mozilla Firefox | `napture/settings-ui.js:2074` |
| `browser_firefox_desc` | Import the selected data from Firefox | `napture/settings-ui.js:2075` |
| `import_from_firefox` | Import from Firefox | `napture/settings-ui.js:2077` |
| `search_engine_google` | Google | `napture/settings-ui.js:2092` |
| `search_engine_duckduckgo` | DuckDuckGo | `napture/settings-ui.js:2093` |
| `search_engine_bing` | Microsoft Bing | `napture/settings-ui.js:2094` |
| `search_engine_brave` | Brave Search | `napture/settings-ui.js:2095` |
| `search_engine_ecosia` | Ecosia | `napture/settings-ui.js:2096` |
| `third_party_cookies_label` | Third-Party Cookies & Storage | `napture/settings-ui.js:2133` |
| `third_party_cookies_desc` | Control how websites store site identifiers across cross-origin frames | `napture/settings-ui.js:2134` |
| `cookies_incognito` | Block in Incognito only | `napture/settings-ui.js:2137` |
| `cookies_block_all` | Block all third-party cookies | `napture/settings-ui.js:2138` |
| `cookies_allow_all` | Allow all cookies | `napture/settings-ui.js:2139` |
| `secure_dns_label` | Secure DNS over HTTPS (DoH) | `napture/settings-ui.js:2181` |
| `secure_dns_desc` | Encrypt domain naming resolution through verified resolvers | `napture/settings-ui.js:2182` |
| `dns_cloudflare` | Cloudflare (1.1.1.1) | `napture/settings-ui.js:2185` |
| `dns_google` | Google Public DNS (8.8.8.8) | `napture/settings-ui.js:2186` |
| `dns_os` | Operating System Default | `napture/settings-ui.js:2187` |
| `containers_site_open_label` | Open a site in a container | `napture/settings-ui.js:2216` |
| `containers_site_open_desc` | This site will open in that container every time. | `napture/settings-ui.js:2217` |
| `container_for_site` | Container for this site | `napture/settings-ui.js:2221` |
| `default_download_dir` | Default OS Downloads directory | `napture/settings-ui.js:2298` |
| `default_browser_badge` | Default Browser | `napture/settings-ui.js:2377` |
| `napture_browser_product` | Napture Browser | `napture/settings-ui.js:2482` |
| `update_preparing` | Preparing download... | `napture/settings-ui.js:2497` |
| `update_channel_stable` | Stable | `napture/settings-ui.js:2510` |
| `update_channel_beta` | Beta | `napture/settings-ui.js:2511` |
| `widevine_help_toggle` | How to fix this | `napture/settings-ui.js:2527` |
| `metric_napture_version` | Napture Browser Version | `napture/settings-ui.js:2537` |
| `metric_neweb_engine` | Neweb-Chromium Engine | `napture/settings-ui.js:2538` |
| `metric_embedded_chromium` | Embedded Chromium Engine | `napture/settings-ui.js:2539` |
| `metric_electron` | Electron Framework Runtime | `napture/settings-ui.js:2540` |
| `metric_node` | Node.js Core Runtime | `napture/settings-ui.js:2541` |
| `metric_v8` | V8 JavaScript Engine | `napture/settings-ui.js:2542` |
| `metric_sqlite` | SQLite Database Engine | `napture/settings-ui.js:2543` |
| `alpha_badge` | Alpha | — |
| `toolbar_customizer_intro` | Customize your top browser toolbar layout. Drag slots to reorder, add items from the tray, or configure custom links and spacers. | `napture/settings-ui.js:2585` |
| `settings_clear_desc` | Select which records to delete from the local SQLite database and Chromium storage cache: | `napture/settings-ui.js:2556` |
| `settings_clear_history_option` | Browsing History (SQLite table) | `napture/settings-ui.js:2557` |
| `settings_clear_cookies_option` | Cookies & Site Storage | `napture/settings-ui.js:2558` |
| `settings_clear_cache_option` | Cached Web Images and Files | `napture/settings-ui.js:2559` |
| `settings_clear_downloads_option` | Recent Downloads History List | `napture/settings-ui.js:2560` |
| `inspect_element` | Inspect Element | `napture/main.js:968` |
| `menu_edit` | Edit | `napture/main.js:8083` |
| `menu_view` | View | `napture/main.js:8097` |
| `menu_window` | Window | `napture/main.js:8111` |
| `this_page` | this page | — |
| `pick_color_for` | Pick a color for {domain}… | — |
| `dynamic_background` | Dynamic Background | — |
| `turn_on_dynamic_background` | Turn on Dynamic Background | — |
| `turn_off_dynamic_background` | Turn off Dynamic Background | — |
| `use_automatic_color` | Use automatic color | — |
| `move_to_container` | Move to Container | — |
| `manage_containers` | Manage Containers… | `napture/main/overlays.js:478`<br>`napture/renderer/bookmarks.js:1298`<br>`napture/renderer/renderer.js:2979`<br>`napture/renderer/renderer.js:4883` |
| `site_data_menu` | Site Data | — |
| `clear_site_cache` | Clear Cached Files for This Site | — |
| `clear_site_cookies` | Clear Cookies & Site Data for This Site | — |
| `mute_unmute_tab` | Mute / Unmute Tab | — |
| `copy_page_address` | Copy Page Address | — |
| `zoom_in` | Zoom In | — |
| `zoom_out` | Zoom Out | — |
| `reset_zoom` | Reset Zoom | `napture/main.js:5151` |
| `zoom_level` | Zoom level | — |
| `save_page_as` | Save Page As… | — |
| `reader_mode` | Reader Mode | `napture/main/ipc/page-actions.js:172` |
| `exit_reader_mode` | Exit Reader Mode | — |
| `reader_mode_exit` | Exit reader mode | `napture/main/ipc/page-actions.js:173` |
| `reader_mode_by` | By {author} | `napture/main/ipc/page-actions.js:174` |
| `reader_mode_reading_time` | {minutes} min read | `napture/main/ipc/page-actions.js:175` |
| `reader_mode_unavailable` | Reader Mode is not available for this page. | `napture/renderer/renderer.js:2775` |
| `reader_mode_failed` | Could not open Reader Mode. | `napture/renderer/renderer.js:2774`<br>`napture/renderer/renderer.js:2783` |
| `reader_mode_font_size` | Font size | `napture/main/ipc/page-actions.js:176` |
| `reader_mode_font_smaller` | Smaller text | `napture/main/ipc/page-actions.js:177` |
| `reader_mode_font_larger` | Larger text | `napture/main/ipc/page-actions.js:178` |
| `reader_mode_theme` | Reader theme | `napture/main/ipc/page-actions.js:179` |
| `reader_mode_theme_auto` | Auto | `napture/main/ipc/page-actions.js:180` |
| `reader_mode_theme_light` | Light | `napture/main/ipc/page-actions.js:181` |
| `reader_mode_theme_sepia` | Sepia | `napture/main/ipc/page-actions.js:182` |
| `reader_mode_theme_dark` | Dark | `napture/main/ipc/page-actions.js:183` |
| `permission_wants_to` | wants to | `napture/main/overlays.js:1333` |
| `permission_show_notifications` | Show notifications | `napture/main/overlays.js:1310` |
| `permission_use_cameras` | Use available cameras ({count}) | `napture/main/overlays.js:1304` |
| `permission_use_microphones` | Use available microphones ({count}) | `napture/main/overlays.js:1307` |
| `permission_use_camera_and_microphone` | Use your camera and microphone | `napture/main/overlays.js:1303` |
| `permission_know_location` | Know your location | `napture/main/overlays.js:1311` |
| `permission_read_clipboard` | Read from your clipboard | `napture/main/overlays.js:1312` |
| `permission_use_bluetooth` | Use your Bluetooth devices | `napture/main/overlays.js:1313` |
| `permission_play_protected_content` | Play protected content | `napture/main/overlays.js:1314` |
| `permission_use_nfc` | Use NFC | `napture/main/overlays.js:1315` |
| `permission_share_screen_label` | Share your screen | `napture/main/overlays.js:1309` |
| `permission_share_your_screen` | Share your screen | `napture/main/overlays.js:1346` |
| `permission_share_napture_tab` | Share a Napture tab | `napture/main/overlays.js:1347` |
| `permission_select_tab` | Choose a tab | `napture/main/overlays.js:1348` |
| `permission_no_shareable_tabs` | No other tabs to share | `napture/main/overlays.js:1349` |
| `permission_cancel` | Cancel | `napture/main/overlays.js:1350` |
| `permission_allow_while_visiting` | Allow while visiting the site | `napture/main/overlays.js:1336` |
| `permission_allow_once` | Allow this time | `napture/main/overlays.js:1337` |
| `permission_never_allow` | Never allow | `napture/main/overlays.js:1338` |
| `permission_block` | Block | `napture/main/overlays.js:1335` |
| `permission_allow` | Allow | `napture/main/overlays.js:1334` |
| `permission_preview` | Preview | `napture/main/overlays.js:1339` |
| `permission_stop_preview` | Stop preview | `napture/main/overlays.js:1340` |
| `permission_system_default` | System default | `napture/main/overlays.js:1341` |
| `permission_camera` | Camera | `napture/main/overlays.js:1342` |
| `permission_microphone` | Microphone | `napture/main/overlays.js:1343` |
| `permission_device` | Device | `napture/main/overlays.js:1344` |
| `permission_prompt_close` | Close | `napture/main/overlays.js:1345` |
| `permissions_menu` | Permissions | — |
| `permission_blocked` | Blocked | `napture/renderer/renderer.js:2470` |
| `permission_allowed` | Allowed | — |
| `permission_ask` | Ask | — |
| `permission_ask_again` | Ask every time | — |
| `permission_blocked_badges` | Blocked permissions | — |
| `permission_blocked_badge` | {permission} blocked | `napture/renderer/renderer.js:2460` |
| `permission_updated` | Permissions updated for this site. | `napture/renderer/renderer.js:2606` |
| `permission_update_failed` | Could not update permissions. Try again. | `napture/renderer/renderer.js:2598`<br>`napture/renderer/renderer.js:2610` |
| `downloads_page_title` | Downloads - Napture | `napture/downloads-ui.js:78` |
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
| `enter_new_name` | Enter new name: | `napture/renderer/bookmarks.js:1783` |
| `release_notes_fallback` | Performance improvements and bug fixes. | `napture/release-notes.js:306` |
| `ext_download_timeout` | Extension download timed out | `napture/extensions.js:117` |
| `ext_not_found` | No extension with that ID was found on the Chrome Web Store | `napture/extensions.js:127` |
| `ext_no_package` | The Chrome Web Store returned no package for that ID (it may be unpublished, or still Manifest V2, which is no longer served) | `napture/extensions.js:130` |
| `ext_not_crx` | Downloaded file is not a CRX package | `napture/extensions.js:132` |
| `ext_id_mismatch` | Chrome Web Store returned a different extension ({id}) | `napture/extensions.js:426` |
| `ext_no_manifest` | Downloaded package has no manifest.json | `napture/extensions.js:437` |
| `ext_enter_id` | Enter a Chrome Web Store link or a 32-character extension ID | `napture/extensions.js:404` |
| `search_downloads_placeholder` | Search downloads... | `napture/downloads-ui.js:570` |
| `downloads_all` | All Downloads | `napture/downloads-ui.js:62` |
| `downloads_in_progress` | In Progress | `napture/downloads-ui.js:63` |
| `downloads_completed` | Completed | `napture/downloads-ui.js:64` |
| `downloads_cancelled` | Cancelled | `napture/downloads-ui.js:65` |
| `open_downloads_folder` | Open Downloads Folder | `napture/downloads-ui.js:66` |
| `downloads_local_note` | Your downloaded files are stored locally on this device. | `napture/downloads-ui.js:69` |
| `downloads_updated` | Downloads updated. | `napture/downloads-ui.js:617` |
| `no_downloads_title` | No downloads found | `napture/downloads-ui.js:608` |
| `no_downloads_desc` | Files you download in Napture will appear here. | `napture/downloads-ui.js:609` |
| `view_by_date` | By date | `napture/downloads-ui.js:580`<br>`napture/history-ui.js:633` |
| `view_by_group` | By group | `napture/history-ui.js:634` |
| `view_by_type` | By type | `napture/downloads-ui.js:581` |
| `items_selected` | {count} items selected | `napture/downloads-ui.js:588`<br>`napture/history-ui.js:641` |
| `download` | Download | `napture/main/overlays.js:332`<br>`napture/renderer/renderer.js:8543` |
| `downloaded_file` | Downloaded File | — |
| `download_completed` | Completed | `napture/renderer/renderer.js:8553` |
| `download_completed_size` | Completed — {size} | `napture/renderer/renderer.js:8553` |
| `file_moved_or_missing` | File moved or missing | `napture/renderer/renderer.js:8550` |
| `open_file` | Open file | — |
| `show_in_folder` | Show in folder | `napture/renderer/renderer.js:8579` |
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
| `downloading_item` | Downloading: {name} | `napture/renderer/renderer.js:5336` |
| `unknown_size` | Unknown size | `napture/main/ipc/media.js:289`<br>`napture/main.js:8561` |
| `select_download_location` | Select Download Location | `napture/main/ipc/preferences.js:341` |
| `download_progress_eta` | {progress}% • ETA {eta} | `napture/main/ipc/media.js:379` |
| `download_failed` | The download failed. | `napture/main/ipc/media.js:364` |
| `download_failed_with_reason` | Download failed: {reason} | `napture/renderer/renderer.js:5553` |
| `status_done` | Done | `napture/main/overlays.js:333` |
| `status_downloading` | Downloading | `napture/main/overlays.js:337` |
| `status_downloading_dots` | Downloading... | `napture/main.js:8591`<br>`napture/renderer/renderer.js:5313`<br>`napture/renderer/renderer.js:5494`<br>`napture/renderer/renderer.js:6974`<br>`napture/renderer/renderer.js:8548` |
| `status_failed` | Failed | `napture/main/ipc/media.js:314`<br>`napture/main/ipc/media.js:363`<br>`napture/main/overlays.js:335` |
| `status_cancelled` | Cancelled | `napture/main/ipc/downloads.js:84`<br>`napture/main/ipc/downloads.js:101`<br>`napture/main/ipc/media.js:356`<br>`napture/main/overlays.js:339`<br>`napture/main.js:8646` |
| `status_paused` | Paused | `napture/main/ipc/downloads.js:49`<br>`napture/main.js:8614`<br>`napture/renderer/renderer.js:5312` |
| `status_resuming` | Resuming... | `napture/main/ipc/downloads.js:64` |
| `status_interrupted` | Interrupted | `napture/main.js:8651` |
| `status_just_now` | Just now | `napture/main/ipc/media.js:335`<br>`napture/main.js:8633` |
| `status_starting` | Starting… | `napture/main/ipc/media.js:290` |
| `status_calculating` | Calculating... | `napture/main.js:7479` |
| `status_finishing` | Finishing... | `napture/main.js:7482` |
| `remaining_seconds` | {seconds}s left | `napture/main.js:7484` |
| `remaining_minutes_seconds` | {minutes}m {seconds}s left | `napture/main.js:7485` |
| `remaining_hours_minutes` | {hours}h {minutes}m left | `napture/main.js:7486` |
| `media_format_unavailable` | That audio or video format is not available. | `napture/main/ipc/media.js:282` |
| `ytdlp_start_failed` | Could not start yt-dlp. | `napture/main/ipc/media.js:315`<br>`napture/main/ipc/media.js:318` |
| `ytdlp_missing` | Could not start yt-dlp. Install yt-dlp and make sure it is on your PATH. | `napture/main/ipc/media.js:319` |
| `media_download_failed` | The media download failed. | `napture/renderer/renderer.js:5552` |
| `media_download_start_failed` | Could not start the media download. | `napture/renderer/renderer.js:2759` |
| `media_file` | Media file | `napture/renderer/renderer.js:5559` |
| `saved_file` | Saved {name} | `napture/renderer/renderer.js:5560` |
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
| `history_local_note` | Your browsing history is stored locally on this device. | `napture/history-ui.js:65` |
| `history_updated` | History updated. | `napture/history-ui.js:669` |
| `history_recent` | Recent | — |
| `history_today` | Today | `napture/renderer/renderer.js:6084` |
| `history_yesterday` | Yesterday | `napture/renderer/renderer.js:6085` |
| `history_older` | Older | `napture/renderer/renderer.js:6086` |
| `history_today_date` | Today - {date} | — |
| `history_yesterday_date` | Yesterday - {date} | — |
| `no_browsing_history` | No browsing history | `napture/renderer/renderer.js:8672` |
| `untitled` | Untitled | `napture/renderer/renderer.js:8681` |
| `no_recent_downloads` | No recent downloads | `napture/main/overlays.js:328`<br>`napture/renderer/renderer.js:5357`<br>`napture/renderer/renderer.js:8534` |
| `no_recent_history` | No recent history | `napture/main/overlays.js:384` |
| `history_item` | History Item | `napture/main/overlays.js:388` |
| `clear_recent_history` | Clear recent history | `napture/main/overlays.js:441` |
| `clear_history_option` | Browsing History (URLs, titles, timestamps) | `napture/downloads-ui.js:627`<br>`napture/history-ui.js:679` |
| `clear_cookies_option` | Cookies and Site Storage Data | `napture/downloads-ui.js:631`<br>`napture/history-ui.js:683` |
| `clear_cache_option` | Cached Images and Files | `napture/downloads-ui.js:635`<br>`napture/history-ui.js:687` |
| `clear_downloads_option` | Download Records | `napture/downloads-ui.js:639`<br>`napture/history-ui.js:691` |
| `downloads_category_archive` | Archives & Compressed | — |
| `downloads_category_executable` | Applications & Installers | — |
| `downloads_category_media` | Media & Images | — |
| `downloads_category_document` | Documents | — |
| `downloads_category_other` | Other Files | — |
| `import_bookmarks_file` | Import Bookmarks File | `napture/main/ipc/import.js:33` |
| `filter_bookmark_files` | Bookmark Files (*.html, *.htm, *.json) | `napture/main/ipc/import.js:36` |
| `filter_html_files` | HTML Files (*.html, *.htm) | `napture/main/ipc/import.js:37` |
| `filter_json_files` | JSON Files (*.json) | `napture/main/ipc/import.js:38` |
| `filter_all_files` | All Files (*.*) | `napture/main/ipc/import.js:39` |
| `file_does_not_exist` | File does not exist | `napture/main/ipc/import.js:49` |
| `no_valid_bookmarks` | No valid bookmarks found in specified file | `napture/main/ipc/import.js:70` |
| `import_completed` | Import Completed | `napture/main/ipc/import.js:79`<br>`napture/main/ipc/import.js:588` |
| `import_finished` | Import Finished | `napture/main/ipc/import.js:588` |
| `import_bookmarks_summary` | Successfully imported {count} bookmarks from file! | `napture/main/ipc/import.js:80` |
| `import_count_bookmarks` | {count} bookmarks | `napture/main/ipc/import.js:581` |
| `import_count_history` | {count} history items | `napture/main/ipc/import.js:582` |
| `import_count_cookies` | {count} cookies | `napture/main/ipc/import.js:583` |
| `import_summary` | Successfully imported {items}! | `napture/main/ipc/import.js:585` |
| `import_no_data` | No matching data found to import. | `napture/main/ipc/import.js:586` |
| `update_dialog_title` | Napture update | `napture/main/updater.js:554` |
| `update_manual_message` | Napture could not install the update automatically. | `napture/main/updater.js:555` |
| `update_manual_detail` | Run this command in a terminal, then open Napture again:\n\n{command} | `napture/main/updater.js:556` |
| `copy_command` | Copy command | `napture/main/updater.js:557` |
| `update_downloaded` | Downloaded | `napture/renderer/renderer.js:6977` |
| `update_retry_download` | Retry Download | `napture/renderer/renderer.js:6980` |
| `update_installing` | Installing... | `napture/renderer/renderer.js:6989` |
| `update_retry_install` | Retry Install | `napture/renderer/renderer.js:7004` |
| `page_kept_crashing` | The page kept crashing | `napture/main.js:2890` |
| `force_update_title` | Napture Force Update | `napture/protocol-handler.js:1303` |
| `force_update_checking` | Checking for updates... | `napture/protocol-handler.js:1319` |
| `force_update_api_unavailable` | Updater API not available. | `napture/protocol-handler.js:1326` |
| `force_update_found_prefix` | Update found (v | `napture/protocol-handler.js:1333` |
| `force_update_new_version` | new | `napture/protocol-handler.js:1333` |
| `force_update_installing` | ). Installing update... | `napture/protocol-handler.js:1333` |
| `force_update_check_failed` | Unable to check for updates:  | `napture/protocol-handler.js:1338` |
| `force_update_up_to_date` | Napture is up to date | `napture/protocol-handler.js:1340` |
| `force_update_error` | Update error:  | `napture/protocol-handler.js:1343` |
| `force_update_unknown_error` | Unknown error | `napture/protocol-handler.js:1343` |
| `about_napture_version` | Napture Version | `napture/protocol-handler.js:1140` |
| `about_technical_details` | Technical Details | `napture/protocol-handler.js:1148` |
| `about_version_developer` | v{version} (Developer Build) | `napture/main.js:5339` |
| `about_browser_description` | A next-generation vertical tab browser built for modern fluid web navigation, high performance, and customized desktop workflow. | `napture/main.js:5342` |
| `about_runtime_engine` | Runtime Engine | `napture/main.js:5347` |
| `about_architecture` | Architecture | `napture/main.js:5351` |
| `about_platform` | Platform | `napture/main.js:5355` |
| `about_custom_protocols` | Custom Protocols | `napture/main.js:5359` |
| `about_protocols_registered` | napture:// Registered | `napture/main.js:5360` |
| `keyboard_shortcuts_title` | Napture Keyboard Shortcuts | `napture/main.js:4996`<br>`napture/main.js:5216` |
| `keyboard_shortcuts_page_title` | Keyboard Shortcuts | `napture/protocol-handler.js:1164` |
| `shortcuts_subtitle` | Napture navigation & control hotkeys | `napture/protocol-handler.js:1271` |
| `shortcuts_category_navigation` | Navigation | `napture/main.js:5090`<br>`napture/protocol-handler.js:1274` |
| `shortcuts_category_tabs` | Tab Management | `napture/main.js:5113`<br>`napture/protocol-handler.js:1282` |
| `shortcuts_category_view` | View Controls | `napture/main.js:5144` |
| `shortcuts_focus_address_bar` | Focus Address Bar | `napture/main.js:5093`<br>`napture/protocol-handler.js:1276` |
| `shortcuts_hard_reload` | Hard Reload | `napture/main.js:5101` |
| `shortcuts_go_back_forward` | Go Back / Forward | `napture/main.js:5105`<br>`napture/protocol-handler.js:1278` |
| `shortcuts_close_active_tab` | Close Active Tab | `napture/main.js:5120`<br>`napture/protocol-handler.js:1285` |
| `shortcuts_reopen_closed_tab` | Reopen Closed Tab | `napture/main.js:5124`<br>`napture/protocol-handler.js:1286` |
| `shortcuts_next_previous_tab` | Next / Previous Tab | `napture/main.js:5128`<br>`napture/protocol-handler.js:1287` |
| `shortcuts_jump_to_tab` | Jump to Tab 1 – 8 | `napture/main.js:5132` |
| `shortcuts_jump_to_last_tab` | Jump to Last Tab | `napture/main.js:5136` |
| `shortcuts_zoom_in_out` | Zoom In / Out | `napture/main.js:5147` |
| `error_unknown_target` | Unknown Target | `napture/protocol-handler.js:410`<br>`napture/protocol-handler.js:417` |
| `error_could_not_resolve_server` | Could not resolve server | `napture/protocol-handler.js:420`<br>`napture/protocol-handler.js:427` |
| `error_unable_to_reach` | Napture was unable to reach or resolve the server for this address. | `napture/protocol-handler.js:421` |
| `error_dns_not_found` | The server IP address could not be found. Check your DNS configuration or internet connection. | `napture/protocol-handler.js:428` |
| `error_connection_refused` | Connection Refused | `napture/protocol-handler.js:430` |
| `error_connection_refused_desc` | The target server actively refused the connection. The server may be offline or unreachable on this port. | `napture/protocol-handler.js:431` |
| `error_connection_timed_out` | Connection Timed Out | `napture/protocol-handler.js:433` |
| `error_connection_timed_out_desc` | The server took too long to respond. The website might be experiencing issues or high traffic. | `napture/protocol-handler.js:434` |
| `error_no_internet` | No Internet Connection | `napture/protocol-handler.js:436` |
| `error_no_internet_desc` | Your computer appears to be offline. Verify your network cables, Wi-Fi, or router settings. | `napture/protocol-handler.js:437` |
| `error_connection_reset` | Connection Reset | `napture/protocol-handler.js:439` |
| `error_connection_reset_desc` | The connection was unexpectedly terminated by the remote host or intermediate gateway. | `napture/protocol-handler.js:440` |
| `error_address_unreachable` | Address Unreachable | `napture/protocol-handler.js:442` |
| `error_address_unreachable_desc` | The network address is unreachable from your current routing path. | `napture/protocol-handler.js:443` |
| `error_security_certificate` | Security Certificate Error | `napture/protocol-handler.js:445` |
| `error_security_certificate_desc` | A secure SSL/TLS connection could not be established with this server. | `napture/protocol-handler.js:446` |
| `error_connection_failed` | The connection failed: {reason} | `napture/protocol-handler.js:448` |
| `error_retry_connection` | Retry Connection | `napture/protocol-handler.js:574` |
| `error_continue_anyway` | Continue anyway | `napture/protocol-handler.js:575` |
| `error_go_home` | Go to Home | `napture/protocol-handler.js:576` |
| `error_site_unreachable` | Site Unreachable | — |
| `welcome_search_placeholder` | Search or type a URL... | `napture/protocol-handler.js:773` |
