/**
 * CLIENTE WEBRTC — Sinalização, Conexão P2P e Métricas
 * ======================================================
 *
 * Fluxo completo de uma chamada (Peer A inicia, Peer B responde):
 *
 *  PEER A                        SERVIDOR (Django Channels)          PEER B
 *  ------                        --------------------------          ------
 *  getUserMedia()                                                 getUserMedia()
 *  connectWS("sala")  ─────────────────────────────────────────> connectWS("sala")
 *  createPC()
 *  createOffer()
 *  setLocalDescription(offer) ──── relay offer ────────────────> setRemoteDescription(offer)
 *                                                                 createAnswer()
 *                                                                 setLocalDescription(answer)
 *  setRemoteDescription(answer) <─── relay answer ─────────────
 *
 *  [ICE Gathering começa em ambos os lados em paralelo]
 *  onicecandidate ──────────────── relay ICE ──────────────────> addIceCandidate()
 *  addIceCandidate() <─────────── relay ICE ────────────────────onicecandidate
 *
 *  [ICE seleciona o melhor par de candidatos]
 *  iceConnectionState: "connected"
 *  ontrack() ←──── RTP/SRTP direto P2P (sem passar pelo servidor) ────→ ontrack()
 */

// ── Configuração ICE ──────────────────────────────────────────────────────────
//
// iceServers define onde o browser vai buscar candidatos:
//   - STUN: descobre o IP público do peer (reflexivo/srflx)
//   - TURN: aloca um relay caso o caminho direto falhe (relay)
//
// O browser testa os candidatos em paralelo e escolhe o de menor custo.
const ICE_SERVERS = {
  iceServers: [
    // STUN público do Google — descobre IP público, não tem custo de relay
    { urls: "stun:stun.l.google.com:19302" },
    {
      // TURN local (COTURN rodando no Docker) — relay de fallback
      urls: "turn:localhost:3478",
      username: "demo",
      credential: "demo123",
    },
  ],
};

// ── Estado global da sessão ───────────────────────────────────────────────────
let ws = null;           // WebSocket de sinalização (com o Django)
let pc = null;           // RTCPeerConnection (a conexão P2P em si)
let localStream = null;  // MediaStream da câmera/microfone local
let statsInterval = null;

// ── Referências ao DOM ────────────────────────────────────────────────────────
const roomInput   = document.getElementById("room-input");
const btnJoin     = document.getElementById("btn-join");
const btnCall     = document.getElementById("btn-call");
const btnLeave    = document.getElementById("btn-leave");
const btnStats    = document.getElementById("btn-stats");
const localVideo  = document.getElementById("local-video");
const remoteVideo = document.getElementById("remote-video");
const statsOutput = document.getElementById("stats-output");
const logDiv      = document.getElementById("log");

// ── Utilitário de log visual ──────────────────────────────────────────────────
function log(msg, type = "info") {
  const line = document.createElement("div");
  line.className = `log-line ${type}`;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logDiv.appendChild(line);
  logDiv.scrollTop = logDiv.scrollHeight;
}

// ── PASSO 1: Conexão WebSocket de Sinalização ─────────────────────────────────
//
// O WebSocket não carrega mídia — apenas troca as mensagens de controle
// (SDP e ICE candidates) para que os dois peers consigam se localizar
// e negociar os parâmetros de codec/transporte.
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

    // Despacha cada tipo de mensagem de sinalização para o handler correto
    if (msg.type === "offer")             await handleOffer(msg.sdp);
    else if (msg.type === "answer")       await handleAnswer(msg.sdp);
    else if (msg.type === "ice")          await handleRemoteICE(msg.candidate);
    else if (msg.type === "peer_left") {
      log("Peer saiu da sala", "info");
      remoteVideo.srcObject = null;
    }
  };

  ws.onerror = (e) => log(`WebSocket erro: ${e}`, "err");
  ws.onclose = () => log("WebSocket fechado", "info");
}

// Atalho para enviar mensagem de sinalização ao servidor
function send(obj) {
  log(`→ enviando: ${obj.type}`, "send");
  ws.send(JSON.stringify(obj));
}

// ── PASSO 2: Criar RTCPeerConnection ──────────────────────────────────────────
//
// RTCPeerConnection é o objeto central do WebRTC no browser.
// Ele gerencia:
//   - Negociação de codecs (via SDP)
//   - ICE gathering e connectivity checks
//   - DTLS handshake (segurança)
//   - Envio/recebimento de streams RTP/SRTP
function createPC() {
  pc = new RTCPeerConnection(ICE_SERVERS);

  // Adiciona as tracks locais (áudio e vídeo) à conexão.
  // Sem isso, o SDP gerado não incluirá mídias (m=audio / m=video).
  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  // ontrack: chamado quando a mídia remota começa a chegar.
  // Só acontece APÓS ICE conectar e DTLS-SRTP estabelecer as chaves.
  pc.ontrack = ({ streams }) => {
    remoteVideo.srcObject = streams[0];
    log("Stream remoto recebido — mídia P2P ativa");
    btnStats.disabled = false;
  };

  // onicecandidate: chamado cada vez que o ICE agent descobre um novo
  // caminho de rede possível (host, srflx ou relay).
  // Cada candidato precisa ser enviado ao peer remoto via sinalização
  // para que ele possa testar a conectividade do lado dele.
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) {
      log(`ICE candidato local: ${candidate.type} — ${candidate.address ?? "?"}`, "info");
      send({ type: "ice", candidate });
    }
    // candidate === null indica que o gathering terminou (todos encontrados)
  };

  // Monitora o estado do processo ICE para diagnóstico
  pc.oniceconnectionstatechange = () => {
    log(`ICE state: ${pc.iceConnectionState}`, "info");
    // Estados possíveis: new → checking → connected → completed
    // "failed" indica que nenhum par de candidatos funcionou
  };

  pc.onconnectionstatechange = () => {
    log(`Connection state: ${pc.connectionState}`, "info");
  };
}

// ── PASSO 3A: Peer A cria e envia o Offer ─────────────────────────────────────
//
// O peer que clica em "Iniciar chamada" é o ofertante (offerer).
// createOffer() gera um SDP descrevendo as capacidades locais:
//   - codecs suportados (Opus, VP8, H.264...)
//   - parâmetros ICE (ufrag, pwd)
//   - fingerprint DTLS (autenticação do certificado)
async function startCall() {
  createPC();

  const offer = await pc.createOffer();

  // setLocalDescription inicia o ICE gathering — o browser começa a
  // descobrir candidatos assim que o SDP local é definido
  await pc.setLocalDescription(offer);

  // Envia o offer ao peer remoto via WebSocket (sinalização)
  send({ type: "offer", sdp: offer });
}

// ── PASSO 3B: Peer B recebe o Offer e responde com Answer ────────────────────
//
// O peer receptor (answerer) define o offer como descrição remota e
// cria uma resposta (answer) com seus próprios parâmetros de codec/ICE.
async function handleOffer(sdp) {
  if (!pc) createPC();

  // Define os parâmetros do peer remoto (codecs que ele suporta, ICE params...)
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));

  // Cria resposta compatível com o offer recebido
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);  // inicia ICE gathering no Peer B

  // Envia o answer de volta ao Peer A via sinalização
  send({ type: "answer", sdp: answer });
}

// ── PASSO 3C: Peer A recebe o Answer ──────────────────────────────────────────
async function handleAnswer(sdp) {
  // Completa a negociação SDP do lado do ofertante
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  // A partir daqui os dois lados têm SDP local e remoto definidos.
  // O ICE agent começa a testar os pares de candidatos (connectivity checks).
}

// ── PASSO 4: Troca de Candidatos ICE (Trickle ICE) ───────────────────────────
//
// Trickle ICE = candidatos são enviados incrementalmente conforme descobertos,
// sem esperar o gathering completo. Reduz latência de estabelecimento.
async function handleRemoteICE(candidate) {
  try {
    // Adiciona o candidato remoto ao ICE agent local para teste de conectividade
    await pc.addIceCandidate(new RTCIceCandidate(candidate));
    log(`ICE remoto adicionado: ${candidate.type}`, "recv");
  } catch (e) {
    log(`Erro ao adicionar ICE: ${e}`, "err");
  }
}

// ── PASSO 5: Métricas em tempo real (getStats API) ────────────────────────────
//
// getStats() retorna um mapa de RTCStatsReport com dados de todos os
// componentes da conexão: candidatos, codecs, RTP streams, transporte...
// É a mesma fonte de dados usada pelo chrome://webrtc-internals.
async function collectStats() {
  if (!pc) return;
  const reports = await pc.getStats();
  const lines = [];

  reports.forEach(report => {
    // candidate-pair: par ICE que está sendo usado (ou foi selecionado)
    if (report.type === "candidate-pair" && report.state === "succeeded") {
      lines.push(`=== Par ICE selecionado ===`);
      lines.push(`  RTT atual:        ${report.currentRoundTripTime ?? "—"} s`);
      lines.push(`  RTT total:        ${report.totalRoundTripTime ?? "—"} s`);
      lines.push(`  Bytes enviados:   ${report.bytesSent ?? 0}`);
      lines.push(`  Bytes recebidos:  ${report.bytesReceived ?? 0}`);
    }

    // local-candidate / remote-candidate: detalhes de cada candidato
    // O tipo (host/srflx/relay) indica qual caminho de rede está sendo usado
    if (report.type === "local-candidate") {
      lines.push(`Local:  ${report.candidateType} — ${report.address}:${report.port}`);
    }
    if (report.type === "remote-candidate") {
      lines.push(`Remote: ${report.candidateType} — ${report.address}:${report.port}`);
    }

    // inbound-rtp: métricas do stream RTP recebido
    // jitter e packetsLost são os principais indicadores de qualidade
    if (report.type === "inbound-rtp" && report.kind === "audio") {
      lines.push(`=== Audio Inbound (SRTP/Opus) ===`);
      lines.push(`  Jitter:           ${report.jitter ?? "—"} s`);
      lines.push(`  Pacotes perdidos: ${report.packetsLost ?? 0}`);
      lines.push(`  Pacotes recebidos:${report.packetsReceived ?? 0}`);
    }
    if (report.type === "inbound-rtp" && report.kind === "video") {
      lines.push(`=== Video Inbound (SRTP/VP8) ===`);
      lines.push(`  Frames decodados: ${report.framesDecoded ?? 0}`);
      lines.push(`  Frames dropped:   ${report.framesDropped ?? 0}`);
      lines.push(`  Jitter:           ${report.jitter ?? "—"} s`);
    }
  });

  statsOutput.textContent = lines.length ? lines.join("\n") : "Nenhum dado disponível ainda.";
}

// ── Event listeners dos botões ────────────────────────────────────────────────

// "Entrar na sala": captura mídia local e abre WebSocket de sinalização
btnJoin.addEventListener("click", async () => {
  const room = roomInput.value.trim() || "demo";

  // getUserMedia: solicita permissão ao usuário e captura câmera + microfone.
  // Retorna um MediaStream com as tracks de áudio e vídeo.
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  localVideo.srcObject = localStream;
  log("Mídia local capturada (getUserMedia)");

  connectWS(room);
});

// "Iniciar chamada": cria RTCPeerConnection e dispara o fluxo offer/answer
btnCall.addEventListener("click", startCall);

// "Sair": encerra conexão, para as tracks e limpa o estado
btnLeave.addEventListener("click", () => {
  pc?.close();
  ws?.close();
  // Parar as tracks libera câmera e microfone (apaga o indicador no browser)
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

// "Atualizar métricas": coleta e exibe dados do getStats()
btnStats.addEventListener("click", collectStats);
