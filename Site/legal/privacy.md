# Privacy Policy for Napture

**Last Updated:** September 14, 2026

This Privacy Policy explains how Napture ("we," "us," or "our") handles your information when you use the Napture web browser application and related services (collectively, the "Software"). 

We build Napture on a local-first principle: we believe your browsing habits belong exclusively to you.

---

### 1. Information Stored Locally on Your Device
The vast majority of your browsing data never leaves your computer. It is stored locally on your machine in an internal database and includes:
- Browsing history and visited URLs
- Bookmarks and folder hierarchies
- Open tabs, tab hibernation states, and session restores
- User settings and interface preferences

---

### 2. Telemetry and Usage Tracking
- **Zero Telemetry:** All native background metrics, crash reporting systems, and diagnostic telemetry built into underlying browser engines are permanently disabled.
- **No Remote Crash Logs:** Any unexpected application errors or exceptions are logged strictly to your local device's terminal or local logs. We do not receive copies of crash logs.
- **No User Profiling:** We do not track how long you use the browser, nor do we categorize or inspect the types of websites you visit.

---

### 3. Outbound Network Requests and Remote Services
To deliver specific optional features and essential maintenance, Napture communicates with remote servers under the following conditions:

- **Encrypted Sync (Optional):** If you choose to enable multi-device sync, synced data (such as bookmarks or history) is encrypted on your device using AES-256-GCM before transmission. Our sync servers store only encrypted ciphertext and cannot read your data. To manage connected devices, the server logs minimal device metadata (such as device name, platform, connection timestamps, and device identifiers).
- **Omnibar Search Suggestions:** If enabled, queries typed into the address bar are sent to the configured suggestion service (such as Google or our internal suggestion endpoint) to retrieve real-time completions.
- **Website Favicons:** To display tab icons, the browser may fetch public favicon assets from third-party lookup services (e.g., Google Favicons API), which transmits the requested domain name and your IP address to that service.
- **Software Updates:** The browser periodically checks our update server to verify if a newer release exists. This check sends basic environment details (operating system, architecture, and current app version).
- **Server Access Logs:** Standard web server logs (capturing IP addresses and requested URLs) are generated when connecting to our web endpoints for network security and DDoS mitigation.

---

### 4. Data Sharing and Sales
We do not sell, rent, monetize, or trade your personal data or browsing activity to third parties or data brokers under any circumstances.

---

### 5. Contact Us
If you have any questions or feedback regarding this Privacy Policy, please contact us at:
**Email:** [INSERT CONTACT EMAIL, e.g., admin@nebuff.xyz]