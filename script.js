/**
 * Aplicación de Escáner de Códigos de Barras Bajo Demanda
 * Cumple con flujo de estados visuales:
 * - Rojo (#ef4444): Cámara apagada
 * - Amarillo (#eab308): Cámara encendida / lista para escanear / escaneando
 * - Verde (#22c55e): Código capturado durante 2 segundos, luego vuelve a amarillo
 */

// Referencias a elementos del DOM
const frame = document.getElementById('cameraFrame');
    const badge = document.getElementById('statusBadge');
    const btnStartCam = document.getElementById('btnStartCam');
    const btnScan = document.getElementById('btnScan');
    const btnStopCam = document.getElementById('btnStopCam');
    const lastCodeInput = document.getElementById('lastCode');
    const historyList = document.getElementById('historyList');
    const debugLog = document.getElementById('debugLog');

    let html5QrCode = null;
    let cameraActive = false;
    let scanRequested = false;
    let greenTimer = null;

    function logDebug(msg) {
      debugLog.textContent = msg;
    }

    function setFrameState(state, text) {
      frame.classList.remove('ready', 'scanning', 'captured');
      if (state) frame.classList.add(state);
      badge.textContent = text;
    }

    function recordCode(decodedText) {
      lastCodeInput.value = decodedText;

      const li = document.createElement('li');
      li.textContent = decodedText;
      historyList.prepend(li);

      scanRequested = false;
      btnScan.disabled = false;

      clearTimeout(greenTimer);
      setFrameState('captured', 'Código capturado');

      greenTimer = setTimeout(() => {
        if (cameraActive && !scanRequested) {
          setFrameState('ready', 'Cámara lista');
        }
      }, 2000);
    }

    async function startCamera() {
      try {
        if (!window.isSecureContext) {
          logDebug('Error: el navegador bloquea la cámara sin HTTPS o localhost.');
          return;
        }

        if (!html5QrCode) {
          html5QrCode = new Html5Qrcode('reader', { verbose: false });
        }

        const formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.CODE_93,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.CODABAR,
          Html5QrcodeSupportedFormats.QR_CODE
        ];

        await html5QrCode.start(
          { facingMode: 'environment' },
          {
            fps: 15,
            formatsToSupport,
            // Sin qrbox restringido para no recortar códigos largos en 45vh
            experimentalFeatures: { useBarCodeDetectorIfSupported: true }
          },
          (decodedText) => {
            if (!scanRequested) return;
            recordCode(decodedText);
          },
          () => {}
        );

        cameraActive = true;
        scanRequested = false;
        btnStartCam.disabled = true;
        btnScan.disabled = false;
        btnStopCam.disabled = false;
        setFrameState('ready', 'Cámara lista');
        logDebug('Cámara activa. Pulsa "Iniciar lectura".');
      } catch (err) {
        logDebug('Error al iniciar cámara: ' + (err?.message || err));
      }
    }

    function requestScan() {
      if (!cameraActive) return;
      scanRequested = true;
      btnScan.disabled = true;
      setFrameState('scanning', 'Buscando código...');
      logDebug('Buscando código de barras...');
    }

    async function stopCamera() {
      scanRequested = false;
      clearTimeout(greenTimer);

      try {
        if (html5QrCode && cameraActive) {
          await html5QrCode.stop();
          await html5QrCode.clear();
        }
      } catch (err) {
        logDebug('Aviso al detener: ' + (err?.message || err));
      } finally {
        cameraActive = false;
        btnStartCam.disabled = false;
        btnScan.disabled = true;
        btnStopCam.disabled = true;
        setFrameState('', 'Cámara apagada');
        logDebug('Cámara detenida.');
      }
    }

    btnStartCam.addEventListener('click', startCamera);
    btnScan.addEventListener('click', requestScan);
    btnStopCam.addEventListener('click', stopCamera);
