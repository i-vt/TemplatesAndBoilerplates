// Central DOM element references — one place to update when the markup changes.
export const el = {
  // Player
  player: document.getElementById("player"),
  videoOverlay: document.getElementById("videoOverlay"),
  bufferingEl: document.getElementById("bufferingIndicator"),
  playFlash: document.getElementById("playFlash"),
  prefetchBadge: document.getElementById("prefetchBadge"),
  prefetchText: document.getElementById("prefetchText"),
  videoStage: document.querySelector(".video-stage"),

  // Playback bar
  playPauseBtn: document.getElementById("playPauseBtn"),
  seekSlider: document.getElementById("seekSlider"),
  currentTimeEl: document.getElementById("currentTimeEl"),
  totalTimeEl: document.getElementById("totalTimeEl"),
  speedSelector: document.getElementById("speedSelector"),
  fullscreenBtn: document.getElementById("fullscreenBtn"),

  // Header
  roomIdDisplay: document.getElementById("roomIdDisplay"),
  roomSwitcher: document.getElementById("roomSwitcher"),
  liveBadge: document.getElementById("liveBadge"),
  timerBadge: document.getElementById("timerBadge"),
  timerTime: document.getElementById("timerTime"),
  notifToggle: document.getElementById("notifToggle"),
  notifIconOn: document.getElementById("notifIconOn"),
  notifIconOff: document.getElementById("notifIconOff"),
  shareBtn: document.getElementById("shareBtn"),
  connectionStatus: document.getElementById("connectionStatus"),
  toggleControls: document.getElementById("toggleControls"),

  // Controls panel / admin
  controlsPanel: document.getElementById("controlsPanel"),
  videoUrl: document.getElementById("videoUrl"),
  startAtTime: document.getElementById("startAtTime"),
  loadBtn: document.getElementById("loadBtn"),
  adminKey: document.getElementById("adminKey"),
  forgetKeyBtn: document.getElementById("forgetKeyBtn"),
  uploadInput: document.getElementById("uploadInput"),
  uploadBtn: document.getElementById("uploadBtn"),
  uploadProgress: document.getElementById("uploadProgress"),
  progressFill: document.getElementById("progressFill"),
  browseBtn: document.getElementById("browseBtn"),
  fileBrowser: document.getElementById("fileBrowser"),

  // Auto-pause timer + room options
  pauseTimerMinutes: document.getElementById("pauseTimerMinutes"),
  setTimerBtn: document.getElementById("setTimerBtn"),
  cancelTimerBtn: document.getElementById("cancelTimerBtn"),
  autoPlayToggle: document.getElementById("autoPlayToggle"),
  replayToggle: document.getElementById("replayToggle"),

  // Room switch modal
  roomModal: document.getElementById("roomModal"),
  roomModalInput: document.getElementById("roomModalInput"),
  roomModalCancel: document.getElementById("roomModalCancel"),
  roomModalJoin: document.getElementById("roomModalJoin"),

  // Sidebar / chat
  sidebar: document.querySelector(".sidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),
  userCount: document.getElementById("userCount"),
  chatMessages: document.getElementById("chatMessages"),
  chatInput: document.getElementById("chatInput"),
  sendBtn: document.getElementById("sendBtn"),
  emojiBtn: document.getElementById("emojiBtn"),
  emojiPicker: document.querySelector("emoji-picker"),
  participantsList: document.getElementById("participantsList"),

  // Misc
  notifSound: document.getElementById("notifSound"),
  toastContainer: document.getElementById("toast-container"),
};
