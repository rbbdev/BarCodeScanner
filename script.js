/**
 * Aplicación de Escáner de Códigos de Barras Bajo Demanda
 * Cumple con flujo de estados visuales:
 * - Rojo (#ef4444): Cámara apagada
 * - Amarillo (#eab308): Cámara encendida / lista para escanear / escaneando
 * - Verde (#22c55e): Código capturado durante 2 segundos, luego vuelve a amarillo
 */

// Referencias a elementos del DOM
const cameraFrame = document.getElementById("camera-frame");
const videoEl = document.getElementById("camera-video");
const cameraPlaceholder = document.getElementById("camera-placeholder");
const scannerOverlay = document.getElementById("scanner-overlay");
const scanLaser = document.getElementById("scan-laser");
const frameHint = document.getElementById("frame-hint");

const statusBadge = document.getElementById("status-badge");
const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");

const btnStartCamera = document.getElementById("btn-start-camera");
const btnStopCamera = document.getElementById("btn-stop-camera");
const btnScan = document.getElementById("btn-scan");
const btnScanLabel = document.getElementById("btn-scan-label");

const lastCodeInput = document.getElementById("last-code-input");
const historyList = document.getElementById("history-list");
const historyCount = document.getElementById("history-count");
const emptyHistoryMsg = document.getElementById("empty-history-msg");

const errorBox = document.getElementById("error-box");
const errorMessage = document.getElementById("error-message");

// Estado interno de la aplicación
let mediaStream = null;
let isCameraActive = false;
let isScanning = false;
let scanLoopId = null;
let greenTimerId = null;
let totalScans = 0;

// Instancia del lector ZXing y canvas auxiliar para captura de fotogramas
let codeReader = null;
let barcodeDetector = null;
const captureCanvas = document.createElement("canvas");
const captureCtx = captureCanvas.getContext("2d", { willReadFrequently: true });

/**
 * Inicializa los motores de detección (BarcodeDetector nativo si existe + ZXing como respaldo universal)
 */
function initDecoders() {
  try {
    if ("BarcodeDetector" in window) {
      barcodeDetector = new window.BarcodeDetector({
        formats: [
          "code_128",
          "code_39",
          "code_93",
          "codabar",
          "ean_13",
          "ean_8",
          "itf",
          "upc_a",
          "upc_e",
          "qr_code",
          "data_matrix",
          "pdf417",
          "aztec",
        ],
      });
    }
  } catch (e) {
    barcodeDetector = null;
  }

  try {
    if (window.ZXing && window.ZXing.BrowserMultiFormatReader) {
      const hints = new Map();
      hints.set(window.ZXing.DecodeHintType.TRY_HARDER, true);
      codeReader = new window.ZXing.BrowserMultiFormatReader(hints);
    }
  } catch (e) {
    console.error("Error inicializando ZXing:", e);
  }
}

/**
 * Emite un sonido "beep" breve mediante Web Audio API al capturar un código
 */
function playBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime); // Nota C6 clara
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.15);
  } catch (_) {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/**
 * Muestra u oculta mensajes de error en español
 */
function showError(msg) {
  errorMessage.textContent = msg;
  errorBox.classList.remove("hidden");
}

function hideError() {
  errorBox.classList.add("hidden");
  errorMessage.textContent = "";
}

/**
 * Actualiza la apariencia visual del marco de cámara y la insignia de estado
 * @param {'off' | 'ready' | 'scanning' | 'captured'} state
 */
function setVisualState(state) {
  cameraFrame.classList.remove("state-off", "state-ready", "state-captured");

  if (state === "off") {
    cameraFrame.classList.add("state-off");
    statusBadge.className =
      "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-500/20 text-red-400 border border-red-500/30";
    statusDot.className = "w-2 h-2 rounded-full bg-red-500";
    statusText.textContent = "Cámara Apagada";
    scanLaser.classList.add("hidden");
  } else if (state === "ready") {
    cameraFrame.classList.add("state-ready");
    statusBadge.className =
      "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30";
    statusDot.className = "w-2 h-2 rounded-full bg-amber-400";
    statusText.textContent = "Cámara Lista";
    frameHint.textContent = "Listo para escanear";
    frameHint.className =
      "px-3 py-1 rounded-full text-xs font-medium bg-slate-950/80 text-amber-300 border border-amber-400/30 backdrop-blur-sm";
    scanLaser.classList.add("hidden");
  } else if (state === "scanning") {
    cameraFrame.classList.add("state-ready");
    statusBadge.className =
      "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30";
    statusDot.className = "w-2 h-2 rounded-full bg-amber-400 animate-ping";
    statusText.textContent = "Escaneando...";
    frameHint.textContent = "Apunta al código de barras...";
    frameHint.className =
      "px-3 py-1 rounded-full text-xs font-medium bg-amber-500/90 text-slate-950 font-semibold shadow";
    scanLaser.classList.remove("hidden");
  } else if (state === "captured") {
    cameraFrame.classList.add("state-captured");
    statusBadge.className =
      "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30";
    statusDot.className = "w-2 h-2 rounded-full bg-emerald-400";
    statusText.textContent = "¡Código Capturado!";
    frameHint.textContent = "¡Dato capturado!";
    frameHint.className =
      "px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500 text-slate-950 shadow";
    scanLaser.classList.add("hidden");
  }
}

/**
 * Paso 3: Activar la cámara trasera del dispositivo
 */
async function activateCamera() {
  hideError();

  // Verificación de contexto seguro y soporte de mediaDevices
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showError(
      "Tu navegador no permite acceder a la cámara. Asegúrate de abrir esta página mediante HTTPS o localhost.",
    );
    return;
  }

  btnStartCamera.disabled = true;

  try {
    // Solicitar cámara trasera con resolución ideal para códigos de barras
    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    };

    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    videoEl.srcObject = mediaStream;
    await videoEl.play();

    isCameraActive = true;
    cameraPlaceholder.classList.add("hidden");
    videoEl.classList.remove("hidden");
    scannerOverlay.classList.remove("hidden");

    // Cambiar borde a amarillo indicando que está lista para iniciar lectura
    setVisualState("ready");

    // Actualizar estado de botones
    btnStartCamera.disabled = true;
    btnStopCamera.disabled = false;
    btnScan.disabled = false;
    btnScanLabel.textContent = "Iniciar Lectura";
  } catch (err) {
    console.error("Error al activar cámara:", err);
    btnStartCamera.disabled = false;
    setVisualState("off");

    if (
      err.name === "NotAllowedError" ||
      err.name === "PermissionDeniedError"
    ) {
      showError(
        "Permiso denegado: Por favor autoriza el acceso a la cámara en la configuración de tu navegador.",
      );
    } else if (
      err.name === "NotFoundError" ||
      err.name === "DevicesNotFoundError"
    ) {
      showError(
        "No se encontró ninguna cámara disponible en este dispositivo.",
      );
    } else if (err.name === "NotReadableError") {
      showError("La cámara está siendo utilizada por otra aplicación.");
    } else {
      showError(
        "No se pudo iniciar la cámara. Verifica que estés usando una conexión segura (HTTPS).",
      );
    }
  }
}

/**
 * Apagar y detener la cámara completamente (vuelve el marco a rojo)
 */
function stopCamera() {
  stopScanningLoop();

  if (greenTimerId) {
    clearTimeout(greenTimerId);
    greenTimerId = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }

  videoEl.pause();
  videoEl.srcObject = null;
  videoEl.classList.add("hidden");
  scannerOverlay.classList.add("hidden");
  cameraPlaceholder.classList.remove("hidden");

  isCameraActive = false;
  isScanning = false;

  // Devolver marco a rojo
  setVisualState("off");

  // Restablecer botones
  btnStartCamera.disabled = false;
  btnStopCamera.disabled = true;
  btnScan.disabled = true;
  btnScanLabel.textContent = "Iniciar Lectura";
}

/**
 * Detiene únicamente el ciclo de búsqueda activa de códigos
 */
function stopScanningLoop() {
  isScanning = false;
  if (scanLoopId) {
    cancelAnimationFrame(scanLoopId);
    scanLoopId = null;
  }
}

/**
 * Paso 4: Iniciar búsqueda activa bajo demanda hasta capturar un único código
 */
function startScanning() {
  if (!isCameraActive || isScanning) return;

  hideError();

  // Si había un temporizador verde pendiente de una lectura anterior, limpiarlo
  if (greenTimerId) {
    clearTimeout(greenTimerId);
    greenTimerId = null;
  }

  isScanning = true;
  btnScan.disabled = true;
  btnScanLabel.textContent = "Buscando código...";
  setVisualState("scanning");

  let lastAttemptTime = 0;
  const scanIntervalMs = 120; // Analizar ~8 fotogramas por segundo para fluidez y bajo consumo

  async function scanFrame(timestamp) {
    if (!isScanning || !isCameraActive) return;

    if (
      timestamp - lastAttemptTime >= scanIntervalMs &&
      videoEl.readyState >= videoEl.HAVE_ENOUGH_DATA
    ) {
      lastAttemptTime = timestamp;
      const detectedText = await detectBarcodeFromVideo();

      if (detectedText && isScanning) {
        handleBarcodeCaptured(detectedText);
        return; // Detener el ciclo inmediatamente tras capturar uno
      }
    }

    scanLoopId = requestAnimationFrame(scanFrame);
  }

  scanLoopId = requestAnimationFrame(scanFrame);
}

/**
 * Intenta decodificar un código de barras desde el fotograma actual del video
 */
async function detectBarcodeFromVideo() {
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) return null;

  // 1. Intentar primero con la API nativa BarcodeDetector si está soportada
  if (barcodeDetector) {
    try {
      const barcodes = await barcodeDetector.detect(videoEl);
      if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
        return barcodes[0].rawValue.trim();
      }
    } catch (_) {
      // Continuar con fallback ZXing
    }
  }

  // 2. Fallback universal con ZXing dibujando el fotograma en un canvas
  if (codeReader) {
    try {
      captureCanvas.width = vw;
      captureCanvas.height = vh;
      captureCtx.drawImage(videoEl, 0, 0, vw, vh);
      const result = codeReader.decodeFromCanvas(captureCanvas);
      if (result && result.getText()) {
        return result.getText().trim();
      }
    } catch (_) {
      // ZXing lanza NotFoundException cuando no hay código en el fotograma; es normal
    }
  }

  return null;
}

/**
 * Maneja la captura exitosa de un código de barras:
 * - Detiene la búsqueda activa
 * - Pone el marco en verde por 2 segundos y luego vuelve a amarillo
 * - Actualiza el cuadro de texto principal (se mantiene hasta el próximo escaneo)
 * - Inserta el código al inicio (top) del historial
 */
function handleBarcodeCaptured(codeValue) {
  stopScanningLoop();

  // Feedback táctil y sonoro
  if (navigator.vibrate) {
    navigator.vibrate(100);
  }
  playBeep();

  // Paso 5: Actualizar cuadro de texto del último código leído (permanece visible)
  lastCodeInput.value = codeValue;

  // Paso 6: Agregar al inicio (top) de la lista de historial (permite duplicados)
  addCodeToHistory(codeValue);

  // Paso 4: Marco de cámara en VERDE por 2 segundos, luego vuelve a AMARILLO
  setVisualState("captured");
  btnScanLabel.textContent = "Código Capturado";

  greenTimerId = setTimeout(() => {
    greenTimerId = null;
    if (isCameraActive) {
      setVisualState("ready");
      btnScan.disabled = false;
      btnScanLabel.textContent = "Iniciar Lectura";
    }
  }, 2000);
}

/**
 * Inserta un código leído siempre al inicio (top) de la lista visual
 */
function addCodeToHistory(codeValue) {
  totalScans += 1;

  // Ocultar mensaje de lista vacía si es la primera lectura
  if (emptyHistoryMsg) {
    emptyHistoryMsg.remove();
  }

  // Actualizar contador
  historyCount.textContent = `${totalScans} ${totalScans === 1 ? "lectura" : "lecturas"}`;

  // Obtener hora actual formateada HH:MM:SS
  const now = new Date();
  const timeStr = now.toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  // Crear elemento <li>
  const li = document.createElement("li");
  li.className = "py-2.5 flex items-center justify-between gap-2 text-sm";

  const leftGroup = document.createElement("div");
  leftGroup.className = "flex items-center gap-2 min-w-0";

  const indexBadge = document.createElement("span");
  indexBadge.className =
    "text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0";
  indexBadge.textContent = `#${totalScans}`;

  const codeSpan = document.createElement("span");
  codeSpan.className =
    "font-mono font-semibold text-slate-100 truncate select-all";
  codeSpan.textContent = codeValue;

  const timeSpan = document.createElement("span");
  timeSpan.className = "text-[11px] text-slate-500 shrink-0 font-mono";
  timeSpan.textContent = timeStr;

  leftGroup.appendChild(indexBadge);
  leftGroup.appendChild(codeSpan);
  li.appendChild(leftGroup);
  li.appendChild(timeSpan);

  // Insertar siempre al principio (top) de la lista
  historyList.insertBefore(li, historyList.firstChild);
}

// Asignación de eventos de botones
btnStartCamera.addEventListener("click", activateCamera);
btnStopCamera.addEventListener("click", stopCamera);
btnScan.addEventListener("click", startScanning);

// Liberar la cámara si el usuario cierra o cambia de pestaña
window.addEventListener("beforeunload", stopCamera);

// Inicializar decodificadores al cargar la página
window.addEventListener("load", initDecoders);
