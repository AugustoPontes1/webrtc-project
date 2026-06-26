# WebRTC Demo — Django Channels + COTURN

Projeto de estudo para a disciplina **Tecnologia em Sistemas de Telecomunicações — IFPB**.  
Demonstra na prática: sinalização WebRTC, ICE/STUN/TURN, SDP Offer/Answer e métricas de qualidade.

---

## Arquitetura

```
  PEER A (browser)                                        PEER B (browser)
  ────────────────                                        ────────────────
  getUserMedia()                                          getUserMedia()
       │                                                       │
       │ WebSocket (sinalização)         WebSocket (sinalização)│
       └──────────────────┐         ┌────────────────────────── ┘
                          ▼         ▼
                   ┌─────────────────────┐
                   │  Django + Channels  │   ← servidor de sinalização
                   │  (relay de SDP/ICE) │     troca offer, answer, candidatos
                   └─────────────────────┘
                          │
                   ┌──────┴──────┐
                   │   COTURN    │   ← STUN: descobre IP público
                   │  porta 3478 │     TURN: relay de mídia (fallback)
                   └─────────────┘

       └─────────────── RTP/SRTP direto P2P ───────────────────┘
                  (mídia nunca passa pelo Django)
```

### Por que dois servidores?

| Servidor | Protocolo | O que faz |
|---|---|---|
| Django Channels | WebSocket | Troca mensagens de controle (SDP + ICE candidates) |
| COTURN | UDP/TCP | Ajuda os browsers a atravessar NAT/firewall |

---

## Pré-requisitos

- Docker e Docker Compose instalados
- Navegador moderno (Chrome ou Firefox)
- Câmera e microfone disponíveis

---

## Como Rodar

### 1. Clone e entre no projeto

```bash
cd webrtc-project
```

### 2. Suba os serviços

```bash
docker compose up --build
```

Aguarde até ver:

```
django   | HTTP/WS server running on http://0.0.0.0:8000
coturn   | TURN server started
```

### 3. Abra duas abas do navegador

```
http://localhost:8000
```

> Para testar entre duas máquinas na mesma rede, substitua `localhost` pelo IP
> da máquina host e descomente `external-ip` no `coturn/turnserver.conf`.

### 4. Faça a chamada

Em ambas as abas:
1. Deixe o nome da sala igual (ex: `demo`) e clique **Entrar na sala**
2. Autorize câmera e microfone quando o browser pedir
3. Em **uma** das abas, clique **Iniciar chamada**
4. Acompanhe o log de sinalização — você verá `offer → answer → ICE candidates`
5. Quando `Connection state: connected` aparecer, o vídeo remoto deve aparecer

---

## Fluxo de Sinalização Passo a Passo

```
PEER A                    DJANGO CHANNELS               PEER B
  │                            │                           │
  │── WS connect (sala) ──────>│<── WS connect (sala) ────│
  │                            │                           │
  │   [clica "Iniciar chamada"]│                           │
  │── offer (SDP) ────────────>│── relay offer ──────────>│
  │                            │                           │ setRemoteDescription()
  │                            │                           │ createAnswer()
  │                            │<── answer (SDP) ─────────│
  │<── relay answer ───────────│                           │
  │ setRemoteDescription()     │                           │
  │                            │                           │
  │   [ICE gathering em ambos os lados]                    │
  │── ICE candidate ──────────>│── relay ICE ────────────>│
  │<── relay ICE ──────────────│<── ICE candidate ─────────│
  │                            │                           │
  │<═══════════ RTP/SRTP P2P direto (sem servidor) ═══════>│
```

---

## Conceitos WebRTC Demonstrados

### SDP (Session Description Protocol)

O SDP negocia os parâmetros da sessão entre os peers. Você pode ver o SDP
trocado abrindo o **DevTools → Network → WS** e observando as mensagens.

Exemplo de linhas relevantes no SDP gerado:
```
m=audio 9 UDP/TLS/RTP/SAVPF 111
a=rtpmap:111 opus/48000/2        ← codec Opus, 48kHz, estéreo
a=ice-ufrag:AbCd                 ← credencial ICE
a=fingerprint:sha-256 AA:BB:...  ← autenticação DTLS
a=rtcp-mux                       ← RTP e RTCP na mesma porta
a=sendrecv                       ← direção: envia e recebe
```

### ICE e Tipos de Candidatos

O ICE testa múltiplos caminhos e escolhe o melhor:

| Tipo | Descrição | Quando funciona |
|------|-----------|-----------------|
| `host` | IP local da máquina | Mesma rede (LAN) |
| `srflx` | IP público via STUN | NAT simples (residencial) |
| `relay` | Tráfego via TURN | NAT simétrico, firewall corporativo |

Para forçar o uso de `relay` e ver o COTURN em ação:
- Bloqueie UDP no firewall local, ou
- Remova o servidor STUN do `ICE_SERVERS` em `app.js`

### DTLS-SRTP

A mídia WebRTC é **sempre** criptografada. O `a=fingerprint` no SDP autentica
o certificado DTLS antes de qualquer pacote RTP ser enviado. Por isso capturar
no Wireshark mostra tráfego UDP/RTP mas o payload é ilegível.

---

## Métricas (getStats API)

Após conectar, clique **Atualizar métricas** para ver dados em tempo real:

| Métrica | O que indica |
|---|---|
| `RTT` | Latência de ida e volta — acima de 300ms prejudica conversas |
| `jitter` | Variação de chegada dos pacotes — impacta qualidade do áudio |
| `packetsLost` | Perdas acima de 1–2% degradam a experiência |
| `candidateType` | `host`/`srflx`/`relay` — mostra qual caminho ICE foi escolhido |
| `framesDropped` | Frames descartados — indica congestionamento ou limite de CPU |

Para diagnóstico avançado, abra em outra aba:
```
chrome://webrtc-internals
```

---

## Diagnóstico: Chamada Não Conecta

| Sintoma | Causa provável | O que verificar |
|---|---|---|
| ICE travado em `checking` | UDP bloqueado pelo firewall | Logs do COTURN (`docker compose logs coturn`) |
| `failed` no ICE state | TURN mal configurado | Credenciais em `turnserver.conf` e `app.js` |
| Vídeo não aparece após `connected` | Bug no `ontrack` | DevTools → Console |
| WebSocket não conecta | Django não subiu | `docker compose logs django` |

---

## Estrutura do Projeto

```
webrtc-project/
├── docker-compose.yml             # orquestração dos serviços
│
├── backend/
│   ├── Dockerfile                 # Python 3.12 + Daphne (ASGI server)
│   ├── requirements.txt           # django, channels, daphne
│   ├── config/
│   │   ├── settings.py            # InMemoryChannelLayer, ASGI_APPLICATION
│   │   ├── asgi.py                # roteamento HTTP vs WebSocket
│   │   └── urls.py                # rotas HTTP (serve o frontend)
│   └── signaling/
│       ├── consumers.py           # WebSocket consumer — relay de SDP/ICE
│       ├── routing.py             # padrão de URL WebSocket
│       └── views.py               # serve index.html e app.js
│
├── frontend/
│   ├── index.html                 # UI: vídeos, log de sinalização, métricas
│   └── app.js                     # RTCPeerConnection, getUserMedia, getStats
│
└── coturn/
    └── turnserver.conf            # configuração STUN/TURN
```

---

## Para a Apresentação

### Roteiro sugerido

1. **Mostrar a arquitetura** — explicar que o Django só troca controle, não mídia
2. **Subir e conectar dois browsers** — mostrar o log de sinalização ao vivo
3. **Abrir `chrome://webrtc-internals`** — mostrar o SDP, candidatos ICE, gráficos
4. **Clicar "Atualizar métricas"** — discutir jitter, RTT, tipo de candidato
5. **Simular falha de NAT** — bloquear UDP, mostrar o candidato mudar para `relay`
6. **Discutir o estudo de caso** — "SDP trocado mas mídia não passa" = problema ICE

### Checklist antes da apresentação

- [ ] `docker compose up --build` funciona sem erros
- [ ] Dois browsers conseguem se conectar na mesma máquina
- [ ] O painel de métricas mostra dados após conexão
- [ ] `chrome://webrtc-internals` está aberto e pronto
