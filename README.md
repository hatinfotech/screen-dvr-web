# Screen DVR Web
Static public PWA for authorized Screen DVR instances. This repository contains only public frontend build assets; all login, API calls, video and audio connect directly to the explicitly selected HTTPS DVR service.

The LAN service must support remote API v1 and explicitly allow the frontend origin. The viewer requires a trusted HTTPS certificate on the DVR and any browser local-network permission. No recording or credential is stored on GitHub. The device list is stored locally; session tokens only exist in memory.

The public PWA caches static application files only, never DVR responses. The native local DVR dashboard remains an independent fallback.

Source and build generator: Screen DVR backend project. Publish this static folder using GitHub Pages.
