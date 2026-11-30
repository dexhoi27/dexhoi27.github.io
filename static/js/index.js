"use strict";

// Task slug, display name, source camera and first capture frame.
const families = [
    {
        name: "Toss and catch",
        cover: "tennis-ball",
        tasks: [
            ["softball", "Softball", "08", 2300],
            ["baseball", "Baseball", "01", 2068],
            ["tennis-ball", "Tennis ball", "08", 772],
            ["ping-pong-ball", "Ping-pong ball", "01", 1040],
            ["golf-ball", "Golf ball", "01", 1342],
        ],
    },
    {
        name: "Two-ball rotation",
        cover: "two-golf-balls",
        tasks: [
            ["two-golf-balls", "Two golf balls", "01", 5307],
            ["two-ping-pong-balls", "Two ping-pong balls", "01", 2057],
        ],
    },
    {
        name: "In-hand rotation",
        cover: "thin-square-prism",
        tasks: [
            ["thick-square-prism", "Thick square prism", "08", 3208],
            ["thick-cylinder", "Thick cylinder", "08", 1999],
            ["thin-square-prism", "Thin square prism", "01", 2772],
            ["thin-cylinder", "Thin cylinder", "01", 4518],
        ],
    },
    {
        name: "Nut twisting",
        cover: "black-nut-standard",
        tasks: [
            ["black-nut-standard", "Black nut · standard grip", "01", 380],
            ["black-nut-side", "Black nut · side grip", "01", 856],
            ["silver-nut-standard", "Silver nut · standard grip", "02", 1029],
            ["silver-nut-side", "Silver nut · side grip", "02", 2017],
        ],
    },
    {
        name: "Block flicking",
        cover: "sponge-block",
        tasks: [["sponge-block", "Sponge block", "07", 280]],
    },
    {
        name: "Pen spinning",
        cover: "pen-spinning",
        tasks: [["pen-spinning", "Red pen", "06", 748]],
    },
];

const get = (id) => document.getElementById(id);
const assets = "static/atlas/";
const selector = get("sample");
const sequence = get("sequence-video");
const speed = get("speed");
const model = new AtlasView(
    get("model-canvas"),
    get("model-poster"),
    get("model-status"),
    get("reset-view"),
);
get("reset-view").hidden = false;
let sceneLoad = Promise.resolve();
let currentScene = null;
const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
const sequenceError = document.querySelector(".sequence-error");
const videoFps = 50;
const captureFrameStep = 2;
const encodedSpeed = 0.25;
let family = families[0];
let task;
let attemptedPlayback = false;
let sequenceVisible = true;

function displayFrame(time = sequence.currentTime) {
    const last = Math.max(0, Math.round(sequence.duration * videoFps) - 1);
    const ready = Number.isFinite(last) && !sequence.error;
    const index = ready ? Math.min(last, Math.floor(time * videoFps + 0.0001)) : 0;
    model.setFrame(index);
    get("frame-readout").textContent = "Frame " + (task[3] + index * captureFrameStep);
    get("prev").disabled = !ready || index === 0;
    get("next").disabled = !ready || index === last;
    return index;
}

function stepFrame(direction) {
    sequence.pause();
    const target = displayFrame() + direction;
    // Seek inside the target frame to avoid rounding to the preceding timestamp.
    sequence.currentTime = (target + 0.25) / videoFps;
}

function applySpeed() {
    sequence.defaultPlaybackRate = Number(speed.value) / encodedSpeed;
    sequence.playbackRate = sequence.defaultPlaybackRate;
}

async function playSequence() {
    attemptedPlayback = true;
    const key = task[0];
    ensureScene();
    await sceneLoad;
    if (key !== task[0] || document.hidden || !sequenceVisible) return;
    // The native play control remains usable if the browser restricts autoplay.
    sequence.play().catch(() => {});
}

function ensureScene() {
    const key = task[0];
    if (currentScene !== key) {
        currentScene = key;
        sceneLoad = model.load(assets + key);
    }
}

function showTask(key, fromSelection = true) {
    const resume = fromSelection && (!motion.matches || !sequence.paused);
    task = family.tasks.find((item) => item[0] === key);
    selector.value = key;
    get("sample-heading").textContent = task[1];
    get("sample-family").textContent = family.name;
    get("camera").textContent = "Camera " + task[2];
    sequence.setAttribute("aria-label", task[1] + " RGB capture");
    get("model-poster").alt = "First frame of the " + task[1] + " reconstruction";
    get("model-canvas").setAttribute(
        "aria-label",
        "Rotate and zoom the " + task[1] + " reconstruction",
    );
    const src = assets + key + "-rgb.mp4";
    if (sequence.getAttribute("src") !== src || sequence.error) {
        sequenceError.hidden = true;
        sequence.poster = assets + key + "-rgb-poster.webp";
        sequence.src = src;
        sequence.load();
    }
    if (fromSelection || !("IntersectionObserver" in window)) ensureScene();
    applySpeed();
    displayFrame();
    if (resume) playSequence();
}

function showFamily(group, fromSelection = true) {
    family = group;
    for (const button of get("families").children) {
        button.setAttribute(
            "aria-pressed",
            String(button.dataset.family === family.name),
        );
    }
    selector.replaceChildren(
        ...family.tasks.map(([key, name]) => new Option(name, key)),
    );
    selector.parentElement.hidden = family.tasks.length === 1;
    showTask(family.cover, fromSelection);
}

for (const group of families) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "family";
    button.dataset.family = group.name;
    const image = document.createElement("img");
    image.src = assets + group.cover + "-preview.webp";
    image.alt = "";
    image.loading = "lazy";
    image.width = 360;
    image.height = 240;
    const text = document.createElement("span");
    text.textContent = group.name;
    button.append(image, text);
    button.addEventListener("click", () => showFamily(group));
    get("families").append(button);
}
selector.addEventListener("change", () => showTask(selector.value));
get("prev").addEventListener("click", () => stepFrame(-1));
get("next").addEventListener("click", () => stepFrame(1));
speed.addEventListener("change", applySpeed);
sequence.addEventListener("loadedmetadata", () => {
    applySpeed();
    displayFrame();
});
for (const event of ["seeked", "pause", "emptied"])
    sequence.addEventListener(event, () => displayFrame());
if (!sequence.requestVideoFrameCallback) {
    sequence.addEventListener("timeupdate", () => displayFrame());
}
sequence.addEventListener("play", () => {
    ensureScene();
    attemptedPlayback = true;
});
sequence.addEventListener("error", () => {
    sequenceError.textContent =
        "This sequence could not be loaded. Select another task or reload the page to retry.";
    sequenceError.hidden = false;
    displayFrame();
});
showFamily(family, false);
document.querySelector(".sequence-tools").hidden = false;
if (sequence.requestVideoFrameCallback) {
    function onFrame(_now, { mediaTime }) {
        displayFrame(mediaTime);
        sequence.requestVideoFrameCallback(onFrame);
    }
    sequence.requestVideoFrameCallback(onFrame);
}
if ("IntersectionObserver" in window) {
    let resumeWhenVisible = false;
    const observer = new IntersectionObserver(
        ([entry]) => {
            sequenceVisible = entry.isIntersecting;
            if (!entry.isIntersecting) {
                resumeWhenVisible = !sequence.paused;
                sequence.pause();
            } else {
                ensureScene();
                if (resumeWhenVisible || (!attemptedPlayback && !motion.matches)) {
                    resumeWhenVisible = false;
                    playSequence();
                }
            }
        },
        { threshold: 0.25 },
    );
    observer.observe(sequence);
}

const movie = get("cover-video");
const play = get("cover-play");
const [mobileCover, desktopCover] = movie.querySelectorAll("source");
const mobileLayout = window.matchMedia(mobileCover.media);
const coverSource = () => (mobileLayout.matches ? mobileCover : desktopCover);
movie.poster = coverSource().dataset.poster;
if (motion.matches) {
    movie.autoplay = false;
    movie.pause();
}
// Both layouts contain the same four views in every encoded frame.
// Keep that frame and the user's play/pause choice when crossing the breakpoint.
let coverResume = null;
mobileLayout.addEventListener("change", () => {
    const source = coverSource();
    coverResume ??= {
        time: movie.currentTime,
        playing: !movie.paused || (movie.readyState === 0 && movie.autoplay),
    };
    movie.autoplay = false;
    movie.poster = source.dataset.poster;
    movie.src = source.src;
});
movie.addEventListener("loadedmetadata", () => {
    if (!coverResume || movie.currentSrc !== coverSource().src) return;
    const { time, playing } = coverResume;
    coverResume = null;
    movie.currentTime = time;
    if (playing) movie.play().catch(updatePlayer);
});
play.hidden = false;
function updatePlayer() {
    const active = !movie.paused && !movie.ended;
    play.classList.toggle("is-playing", active);
    play.setAttribute(
        "aria-label",
        active ? "Pause pen-spinning comparison" : "Play pen-spinning comparison",
    );
}
for (const event of ["play", "pause", "ended"])
    movie.addEventListener(event, updatePlayer);
updatePlayer();
play.addEventListener("click", async () => {
    if (!movie.paused) {
        movie.pause();
        return;
    }
    if (movie.ended) movie.currentTime = 0;
    try {
        await movie.play();
    } catch {
        document.querySelector(".capture-caption").textContent = "Video unavailable";
        updatePlayer();
    }
});

const copyCitation = get("copy-citation");
const bibtex = get("citation-bibtex");
if (navigator.clipboard?.writeText) {
    copyCitation.hidden = false;
    copyCitation.addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(bibtex.textContent);
            copyCitation.textContent = "Copied";
        } catch {
            window.getSelection().selectAllChildren(bibtex);
            copyCitation.textContent = "Text selected";
        }
    });
    copyCitation.addEventListener("blur", () => {
        copyCitation.textContent = "Copy BibTeX";
    });
}

const rigLink = get("camera-layout-page");
const rigToggle = get("open-camera-layout");
const rigStage = get("camera-stage");
rigLink.hidden = true;
rigToggle.hidden = false;
rigToggle.addEventListener("click", () => {
    const viewer = rigStage.querySelector("iframe");
    if (viewer) {
        viewer.remove();
        rigStage.firstElementChild.hidden = false;
        rigToggle.setAttribute("aria-expanded", "false");
        rigToggle.textContent = "Explore in 3D";
        return;
    }
    const frame = document.createElement("iframe");
    frame.title = "Interactive eight-camera capture layout";
    frame.src = rigLink.href;
    rigStage.firstElementChild.hidden = true;
    rigStage.append(frame);
    rigToggle.setAttribute("aria-expanded", "true");
    rigToggle.textContent = "Back to image";
    frame.focus();
});
