const askBtn = document.getElementById("askBtn");
const statusDiv = document.getElementById("status");

askBtn.onclick = async () => {
  statusDiv.textContent = "Requesting...";
  statusDiv.className = "";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    statusDiv.textContent = "Permission granted.";
    statusDiv.className = "success";
    askBtn.style.display = "none";
    chrome.runtime.sendMessage({ type: "mic-permission-granted" });
    setTimeout(() => window.close(), 800);
  } catch (err) {
    statusDiv.textContent = `${err.name}: ${err.message}`;
    statusDiv.className = "error";
  }
};
