// Client entry point. Importing a module wires up its listeners.
//
// Load order note: dom.js / store.js / utils.js are imported by the feature
// modules themselves, so everything below is side-effect registration only.
import "./sync.js";        // server-driven playback sync + buffering + duration report
import "./prefetch.js";    // aggressive background download of the full video into browser cache
import "./controls.js";    // play/pause, seek slider, speed, fullscreen, keyboard
import "./chat.js";        // chat, emoji picker, notifications
import "./participants.js";// people list
import "./admin.js";       // stream loading, file browser, upload, admin key storage, room options
import "./autoPauseTimer.js"; // auto-pause countdown badge + set/cancel
import "./ui.js";          // header, tabs, connection status, room join, room switch modal
