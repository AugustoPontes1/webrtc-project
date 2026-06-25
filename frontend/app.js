// ICE servers: STUN público + TURN local (coturn)
const ICE_SERVERS = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    {
      urls: "turn:localhost:3478",
      username: "demo",
      credential: "demo123",
    },
  ],
};

let ws = null;
let pc = null;
let localStream = null;
let statsInterval = null;

// ── DOM refs ──────────────────────────────────────────────
const roomInput   = document.getElementById("room-input");
const btnJoin     = document.getElementById("btn-join");
const btnCall     = document.getElementById("btn-call");
const btnLeave    = document.getElementById("btn-leave");
const btnStats    = document.getElementById("btn-stats");
const localVideo  = document.getElementById("local-video");
const remoteVideo = document.getElementById("remote-video");
const statsOutput = document.getElementById("stats-output");
const logDiv      = document.getElementById("log");

// ── Logging ───────────────────────────────────────────────
function log(msg, type = "info") {
  const line = document.createElement("div");
  line.className = `log-line ${type}`;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logDiv.appendChild(line);
  logDiv.scrollTop = logDiv.scrollHeight;
}

// ── WebSocket (sinalização) ───────────────────────────────
function connectWS(room) {
  const url = `ws://${location.host}/ws/room/${room}/`;
  ws = new WebSocket(url);

  ws.onopen = () => {
    log(`WebSocket conectado — sala: ${room}`);
    btnCall.disabled = false;
    btnLeave.disabled = false;
    btnJoin.disabled = true;
  };

  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    log(`← recebido: ${msg.type}`, "recv");

    if (msg.type === "offer")        await handleOffer(msg.sdp);
    else if (msg.type === "answer")  await handleAnswer(msg.sdp);
    else if (msg.type === "ice")     await handleRemoteICE(msg.candidate);
    else if (msg.type === "peer_left") {
      log("Peer saiu da sala", "info");
      remoteVideo.srcObject = null;
    }
  };

  ws.onerror = (e) => log(`WebSocket erro: ${e}`, "err");
  ws.onclose = () => log("WebSocket fechado", "info");
}

function send(obj) {
  log(`→ enviando: ${obj.type}`, "send");
  ws.send(JSON.stringify(obj));
}

// ── RTCPeerConnection ─────────────────────────────────────
function createPC() {
  pc = new RTCPeerConnection(ICE_SERVERS);

  // Adiciona tracks locais ao peer connection
  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  // Recebe stream remoto
  pc.ontrack = ({ streams }) => {
    remoteVideo.srcObject = streams[0];
    log("Stream remoto recebido");
    btnStats.disabled = false;
  };

  // Envia candidatos ICE ao peer via sinalização
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      log(`ICE candidato local: ${candidate.type} — ${candidate.address ?? "?"}`, "info");
      send({ type: "ice", candidate });
    }
  };

  pc.oniceconnectionstatechange = () => {
    log(`ICE state: ${pc.iceConnectionState}`, "info");
  };

  pc.onconnectionstatechange = () => {
    log(`Connection state: ${pc.connectionState}`, "info");
  };
}

// ── Fluxo Offer/Answer ────────────────────────────────────
async function startCall() {
  createPC();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  send({ type: "offer", sdp: offer });
}

async function handleOffer(sdp) {
  if (!pc) createPC();
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  send({ type: "answer", sdp: answer });
}

async function handleAnswer(sdp) {
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
}

async function handleRemoteICE(candidate) {
  try {
    await pc.addIceCandidate(new RTCIceCandidate(candidate));
    log(`ICE remoto adicionado: ${candidate.type}`, "recv");
  } catch (e) {
    log(`Erro ao adicionar ICE: ${e}`, "err");
  }
}

// ── Métricas (getStats) ───────────────────────────────────
async function collectStats() {
  if (!pc) return;
  const reports = await pc.getStats();
  const lines = [];

  reports.forEach(report => {
    if (report.type === "candidate-pair" && report.state === "succeeded") {
      lines.push(`=== Par ICE selecionado ===`);
      lines.push(`  RTT atual:      ${report.currentRoundTripTime ?? "—"} s`);
      lines.push(`  RTT total:      ${report.totalRoundTripTime ?? "—"} s`);
      lines.push(`  Bytes enviados: ${report.bytesSent ?? 0}`);
      lines.push(`  Bytes recebidos:${report.bytesReceived ?? 0}`);
    }
    if (report.type === "local-candidate") {
      lines.push(`Local candidate: ${report.candidateType} — ${report.address}:${report.port}`);
    }
    if (report.type === "remote-candidate") {
      lines.push(`Remote candidate: ${report.candidateType} — ${report.address}:${report.port}`);
    }
    if (report.type === "inbound-rtp" && report.kind === "audio") {
      lines.push(`=== Audio Inbound ===`);
      lines.push(`  Jitter:         ${report.jitter ?? "—"} s`);
      lines.push(`  Pacotes perdidos:${report.packetsLost ?? 0}`);
      lines.push(`  Pacotes recebidos:${report.packetsReceived ?? 0}`);
    }
    if (report.type === "inbound-rtp" && report.kind === "video") {
      lines.push(`=== Video Inbound ===`);
      lines.push(`  Frames decodados:${report.framesDecoded ?? 0}`);
      lines.push(`  Frames dropped: ${report.framesDropped ?? 0}`);
      lines.push(`  Jitter:         ${report.jitter ?? "—"} s`);
    }
  });

  statsOutput.textContent = lines.length ? lines.join("\n") : "Nenhum dado disponível ainda.";
}

// ── Controles ─────────────────────────────────────────────
btnJoin.addEventListener("click", async () => {
  const room = roomInput.value.trim() || "demo";
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  localVideo.srcObject = localStream;
  log("Mídia local capturada (getUserMedia)");
  connectWS(room);
});

btnCall.addEventListener("click", startCall);

btnLeave.addEventListener("click", () => {
  pc?.close();
  ws?.close();
  localStream?.getTracks().forEach(t => t.stop());
  clearInterval(statsInterval);
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  statsOutput.textContent = "— aguardando conexão —";
  btnJoin.disabled = false;
  btnCall.disabled = true;
  btnLeave.disabled = true;
  btnStats.disabled = true;
  log("Saiu da sala");
});

btnStats.addEventListener("click", collectStats);
