// Camera, button, and results for the bird identifier.
// The same rules as classifier.py: skip background, keep the top 3 birds,
// and show only birds scoring at least 0.2.

const INPUT_SIZE = 224;
const TOP_K = 3;
const MIN_SCORE = 0.2;
const BACKGROUND_LABEL = "background";

const video = document.getElementById("camera");
const button = document.getElementById("identify");
const status = document.getElementById("status");
const uploadButton = document.getElementById("upload-button");
const uploadInput = document.getElementById("upload");
const preview = document.getElementById("preview");
const backButton = document.getElementById("back-to-camera");
let previewing = false;
const captureCanvas = document.createElement("canvas");
captureCanvas.width = INPUT_SIZE;
captureCanvas.height = INPUT_SIZE;
const captureContext = captureCanvas.getContext("2d", { willReadFrequently: true });

const worker = new Worker("worker.js");
let labels = [];
let busy = false;
let modelReady = false;
let cameraReady = false;

// Pure function, so it can be tested without a camera or a model.
function pickBirds(scores, labels, topK = TOP_K, minScore = MIN_SCORE) {
  const ranked = scores
    .map((score, index) => ({ name: labels[index], score }))
    .sort((a, b) => b.score - a.score);

  if (ranked[0].name === BACKGROUND_LABEL) {
    return [];
  }

  const birds = ranked.filter((item) => item.name !== BACKGROUND_LABEL).slice(0, topK);
  return birds.filter((item) => item.score >= minScore);
}

function showStatus(message) {
  status.textContent = message;
}

// The camera button works only when the model and the camera are both ready.
// Upload needs only the model.
function updateButton() {
  button.disabled = busy || !(modelReady && cameraReady);
  button.textContent = busy ? "Identifying..." : "Identify bird";
  uploadButton.disabled = busy || !modelReady;
}

function setBusy(value) {
  busy = value;
  updateButton();
}

// Squash any picture (camera frame or uploaded photo) to a square, the same
// as the Python app does, and return its RGB bytes.
function toRgb(source, width, height) {
  captureContext.drawImage(source, 0, 0, width, height, 0, 0, INPUT_SIZE, INPUT_SIZE);

  const rgba = captureContext.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const rgb = new Uint8Array(INPUT_SIZE * INPUT_SIZE * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return rgb;
}

function classify(source, width, height) {
  setBusy(true);
  showStatus("Identifying...");
  const rgb = toRgb(source, width, height);
  worker.postMessage({ type: "classify", size: INPUT_SIZE, rgb: rgb.buffer }, [rgb.buffer]);
}

function identify() {
  if (busy) {
    return;
  }
  if (video.readyState < 2) {
    showStatus("Camera not ready yet");
    return;
  }
  classify(video, video.videoWidth, video.videoHeight);
}

worker.onmessage = (event) => {
  const message = event.data;

  if (message.type === "ready") {
    modelReady = true;
    if (cameraReady) {
      showStatus("Point the camera at a bird");
    }
    updateButton();
    return;
  }

  if (message.type === "scores") {
    const birds = pickBirds(message.scores, labels);
    showStatus(
      birds.length === 0
        ? "No bird found"
        : birds.map((bird) => `${bird.name} (${Math.round(bird.score * 100)}%)`).join("\n")
    );
    setBusy(false);
    return;
  }

  if (message.type === "error") {
    showStatus(`Error: ${message.error}`);
    setBusy(false);
  }
};

// If the worker's scripts fail to load, the model never reports ready.
// Say so, instead of leaving the buttons silently disabled.
let modelLoadFailed = false;

worker.onerror = (event) => {
  event.preventDefault();
  modelLoadFailed = true;
  showStatus("Could not load the model. Check the internet connection, then reload the page.");
  setBusy(false);
};

const cameraSelect = document.getElementById("camera-select");
const brightnessCanvas = document.createElement("canvas");
brightnessCanvas.width = 16;
brightnessCanvas.height = 16;
const brightnessContext = brightnessCanvas.getContext("2d", { willReadFrequently: true });
let currentStream = null;
let blackChecks = 0;
let showingBlackWarning = false;

async function startCamera(deviceId) {
  if (currentStream) {
    currentStream.getTracks().forEach((track) => track.stop());
  }
  const videoConstraints = deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: "environment" } };
  const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
  currentStream = stream;
  video.srcObject = stream;
  await video.play();
  cameraReady = true;
  blackChecks = 0;
  showingBlackWarning = false;
  if (modelReady) {
    showStatus("Point the camera at a bird");
  }
  updateButton();
  await listCameras();
}

// Fill the dropdown with every camera and select the one in use.
async function listCameras() {
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
    (device) => device.kind === "videoinput"
  );
  const inUse = currentStream.getVideoTracks()[0].getSettings().deviceId;

  cameraSelect.innerHTML = "";
  devices.forEach((device, index) => {
    const option = document.createElement("option");
    option.value = device.deviceId;
    option.textContent = device.label || `Camera ${index + 1}`;
    cameraSelect.appendChild(option);
  });
  cameraSelect.value = inUse;
  cameraSelect.hidden = devices.length < 2;
}

// True if the current picture is almost completely black.
function pictureIsBlack() {
  if (video.readyState < 2) {
    return false;
  }
  brightnessContext.drawImage(video, 0, 0, 16, 16);
  const pixels = brightnessContext.getImageData(0, 0, 16, 16).data;
  let total = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    total += pixels[i] + pixels[i + 1] + pixels[i + 2];
  }
  return total / (16 * 16 * 3) < 5;
}

// Once a second, check the picture. If it stays black, suggest another camera.
setInterval(() => {
  if (!cameraReady || busy || previewing) {
    return;
  }
  blackChecks = pictureIsBlack() ? blackChecks + 1 : 0;
  if (blackChecks >= 5 && !showingBlackWarning) {
    showingBlackWarning = true;
    showStatus("The picture is black. Choose another camera above.");
  } else if (blackChecks === 0 && showingBlackWarning) {
    showingBlackWarning = false;
    showStatus("Point the camera at a bird");
  }
}, 1000);

cameraSelect.addEventListener("change", async () => {
  try {
    await startCamera(cameraSelect.value);
  } catch (error) {
    showStatus(cameraErrorMessage(error));
  }
});

function cameraErrorMessage(error) {
  if (error.name === "NotAllowedError" || error.name === "SecurityError") {
    return "Camera access is blocked. Allow camera access for this site, then reload the page.";
  }
  if (error.name === "NotFoundError" || error.name === "OverconstrainedError") {
    return "No camera found on this device.";
  }
  return `Could not start the camera: ${error.message}`;
}

function showPreview(show) {
  previewing = show;
  video.hidden = show;
  cameraSelect.hidden = show || cameraSelect.options.length < 2;
  preview.hidden = !show;
  backButton.hidden = !show;
  uploadButton.hidden = show;
}

uploadButton.addEventListener("click", () => uploadInput.click());

uploadInput.addEventListener("change", async () => {
  const file = uploadInput.files[0];
  uploadInput.value = "";
  if (!file || busy) {
    return;
  }

  preview.src = URL.createObjectURL(file);
  try {
    await preview.decode();
  } catch (error) {
    showStatus("That file is not a picture I can read. Try a JPEG or PNG.");
    return;
  }
  showPreview(true);
  classify(preview, preview.naturalWidth, preview.naturalHeight);
});

backButton.addEventListener("click", () => {
  if (busy) {
    return;
  }
  showPreview(false);
  showStatus(cameraReady ? "Point the camera at a bird" : "Starting camera...");
});

async function main() {
  showStatus("Loading model and starting camera...");
  updateButton();
  button.addEventListener("click", identify);

  labels = (await (await fetch("labels.txt")).text())
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const modelUrl = new URL("model.tflite", location.href).href;
  worker.postMessage({ type: "load", url: modelUrl });

  try {
    await startCamera();
  } catch (error) {
    // Keep the model message if the model failed; it matters more.
    if (!modelLoadFailed) {
      showStatus(cameraErrorMessage(error));
    }
    updateButton();
  }
}

main();
