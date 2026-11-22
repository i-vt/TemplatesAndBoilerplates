// Participants list (People tab).
import { MY_USERNAME } from "./config.js";
import { el } from "./dom.js";
import { socket } from "./store.js";

socket.on("room:users", (users) => {
  el.userCount.textContent = users.length;
  el.participantsList.innerHTML = "";
  users.forEach((u) => {
    const row = document.createElement("div");
    row.className = "participant-row";
    const avatar = "https://api.dicebear.com/9.x/dylan/svg?seed=" + u;
    row.innerHTML = `<img src="${avatar}" class="avatar-img" alt="${u}">
      <div class="p-name">${u} ${u === MY_USERNAME ? "(You)" : ""}</div>
      <div class="p-status"></div>`;
    el.participantsList.appendChild(row);
  });
});
