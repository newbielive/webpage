const DB_NAME = "ArcadeLauncherDB";
const STORE = "games";
const MAX_ZIP_SIZE = 100 * 1024 * 1024;
const MAX_EXTRACTED_SIZE = 250 * 1024 * 1024;

let db;
let games = [];
let listView = false;
let currentGameUrl = null;

const $ = id => document.getElementById(id);

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: "id" });
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function storeGame(game) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(game);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function deleteStoredGame(id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function getAllGames() {
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function saveSettings() {
  localStorage.setItem("arcadeSettings", JSON.stringify({
    theme: $("theme").value,
    accent: $("accent").value
  }));
}

function loadSettings() {
  const settings = JSON.parse(
    localStorage.getItem("arcadeSettings") || "{}"
  );

  document.body.dataset.theme = settings.theme || "dark";

  document.documentElement.style.setProperty(
    "--accent",
    settings.accent || "#8b5cf6"
  );

  $("theme").value = settings.theme || "dark";
  $("accent").value = settings.accent || "#8b5cf6";
}

function render() {
  const search = $("search").value.toLowerCase();
  const category = $("categoryFilter").value;
  const sort = $("sort").value;

  let filtered = games.filter(game =>
    game.name.toLowerCase().includes(search) &&
    (!category || game.category === category)
  );

  if (sort === "name") {
    filtered.sort((a, b) => a.name.localeCompare(b.name));
  }

  if (sort === "newest") {
    filtered.sort((a, b) => b.created - a.created);
  }

  $("gameCount").textContent = games.length;
  $("gameGrid").classList.toggle("list-view", listView);
  $("layoutBtn").textContent = listView ? "Grid view" : "List view";
  $("emptyState").style.display = games.length ? "none" : "block";
  $("gameGrid").innerHTML = "";

  const categories = [
    ...new Set(games.map(g => g.category).filter(Boolean))
  ];

  const previous = $("categoryFilter").value;

  $("categoryFilter").innerHTML =
    '<option value="">All categories</option>';

  categories.sort().forEach(name => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    $("categoryFilter").append(option);
  });

  $("categoryFilter").value =
    categories.includes(previous) ? previous : "";

  filtered.forEach(game => {
    const card = document.createElement("article");
    card.className = "game-card";

    const cover = document.createElement("div");
    cover.className = "cover";

    if (game.cover) {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(game.cover);
      img.alt = "";
      cover.append(img);
    } else {
      cover.textContent = "🎮";
    }

    const info = document.createElement("div");
    info.className = "game-info";

    const title = document.createElement("h3");
    title.textContent = game.name;

    const description = document.createElement("p");
    description.textContent = game.description || "No description";

    const tag = document.createElement("span");
    tag.className = "category";
    tag.textContent = game.category || "Uncategorised";

    const actions = document.createElement("div");
    actions.className = "game-actions";

    const play = document.createElement("button");
    play.textContent = "Play";
    play.addEventListener("click", () => playGame(game.id));

    const edit = document.createElement("button");
    edit.textContent = "Edit";
    edit.className = "secondary";
    edit.addEventListener("click", () => editGame(game.id));

    const remove = document.createElement("button");
    remove.textContent = "Delete";
    remove.className = "secondary";
    remove.addEventListener("click", () => removeGame(game.id));

    actions.append(play, edit, remove);
    info.append(title, description, tag, actions);
    card.append(cover, info);

    $("gameGrid").append(card);
  });
}

async function importGame(file) {
  if (!file || !file.name.toLowerCase().endsWith(".zip")) {
    throw new Error("Please choose a ZIP file.");
  }

  if (file.size > MAX_ZIP_SIZE) {
    throw new Error("ZIP files must be smaller than 100 MB.");
  }

  if (!window.JSZip) {
    throw new Error("ZIP library failed to load. Check your internet.");
  }

  const zip = await JSZip.loadAsync(file);
  const files = [];
  let totalSize = 0;

  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;

    const normalPath = path.replace(/\\/g, "/");

    if (
      normalPath.startsWith("/") ||
      normalPath.split("/").includes("..")
    ) {
      continue;
    }

    const blob = await entry.async("blob");
    totalSize += blob.size;

    if (totalSize > MAX_EXTRACTED_SIZE) {
      throw new Error("Extracted game is too large (250 MB limit).");
    }

    files.push({
      path: normalPath,
      blob
    });
  }

  const html =
    files.find(f => /(^|\/)index\.html$/i.test(f.path)) ||
    files.find(f => /(^|\/)main\.html$/i.test(f.path));

  if (!html) {
    throw new Error("Couldn't find index.html or main.html in the ZIP.");
  }

  const id = crypto.randomUUID();
  const coverFile = $("gameCover").files[0] || null;

  const game = {
    id,
    name: $("gameName").value.trim() ||
      file.name.replace(/\.zip$/i, ""),
    description: $("gameDescription").value.trim(),
    category: $("gameCategory").value.trim() || "Uncategorised",
    cover: coverFile,
    files,
    entry: html.path,
    created: Date.now()
  };

  await storeGame(game);
  games.push(game);
  render();
}

function playGame(id) {
  const game = games.find(g => g.id === id);
  if (!game) return;

  const urls = new Map();

  game.files.forEach(file => {
    urls.set(file.path, URL.createObjectURL(file.blob));
  });

  const htmlFile = game.files.find(f => f.path === game.entry);
  const reader = new FileReader();

  reader.onload = () => {
    let html = reader.result;

    html = html.replace(
      /(src|href)=["']([^"'#]+)["']/gi,
      (match, attribute, path) => {
        if (/^(https?:|data:|blob:|\/\/|mailto:|javascript:)/i.test(path)) {
          return match;
        }

        const resolved = new URL(
          path,
          "https://launcher.invalid/" + game.entry
        );

        const relative = decodeURIComponent(
          resolved.pathname.replace(/^\/+/, "")
        );

        const blobUrl = urls.get(relative);

        return blobUrl
          ? `${attribute}="${blobUrl}"`
          : match;
      }
    );

    if (currentGameUrl) {
      URL.revokeObjectURL(currentGameUrl);
    }

    currentGameUrl = URL.createObjectURL(
      new Blob([html], { type: "text/html" })
    );

    $("playerTitle").textContent = game.name;
    $("gameFrame").src = currentGameUrl;
    $("playerDialog").showModal();
  };

  reader.readAsText(htmlFile.blob);
}

function editGame(id) {
  const game = games.find(g => g.id === id);
  if (!game) return;

  $("editId").value = id;
  $("editName").value = game.name;
  $("editDescription").value = game.description;
  $("editCategory").value = game.category;
  $("editCover").value = "";

  $("editDialog").showModal();
}

async function removeGame(id) {
  const game = games.find(g => g.id === id);

  if (!game || !confirm(`Delete "${game.name}" from your library?`)) {
    return;
  }

  await deleteStoredGame(id);
  games = games.filter(g => g.id !== id);
  render();
}

$("importBtn").onclick = () => $("importDialog").showModal();
$("emptyImportBtn").onclick = () => $("importDialog").showModal();
$("settingsBtn").onclick = () => $("settingsDialog").showModal();

document.querySelectorAll("[data-close]").forEach(button => {
  button.onclick = () => $(button.dataset.close).close();
});

$("importForm").onsubmit = async event => {
  event.preventDefault();
  $("importStatus").textContent = "Importing...";

  try {
    await importGame($("gameZip").files[0]);

    $("importDialog").close();
    $("importForm").reset();
    $("importStatus").textContent = "";
  } catch (error) {
    $("importStatus").textContent = error.message;
  }
};

$("editForm").onsubmit = async event => {
  event.preventDefault();

  const game = games.find(g => g.id === $("editId").value);
  if (!game) return;

  game.name = $("editName").value.trim();
  game.description = $("editDescription").value.trim();
  game.category =
    $("editCategory").value.trim() || "Uncategorised";

  const cover = $("editCover").files[0];

  if (cover) {
    game.cover = cover;
  }

  await storeGame(game);
  $("editDialog").close();
  render();
};

$("settingsForm").onsubmit = event => {
  event.preventDefault();
  saveSettings();
  loadSettings();
  $("settingsDialog").close();
};

$("search").oninput = render;
$("categoryFilter").onchange = render;
$("sort").onchange = render;

$("layoutBtn").onclick = () => {
  listView = !listView;
  render();
};

$("closePlayer").onclick = () => {
  $("gameFrame").src = "about:blank";
  $("playerDialog").close();

  if (currentGameUrl) {
    URL.revokeObjectURL(currentGameUrl);
  }

  currentGameUrl = null;
};

$("exportBtn").onclick = async () => {
  const backup = {
    version: 1,
    settings: localStorage.getItem("arcadeSettings"),

    games: await Promise.all(games.map(async game => ({
      ...game,

      cover: game.cover ? {
        type: game.cover.type,
        data: await blobToBase64(game.cover)
      } : null,

      files: await Promise.all(game.files.map(async file => ({
        path: file.path,
        type: file.blob.type,
        data: await blobToBase64(file.blob)
      })))
    })))
  };

  const blob = new Blob(
    [JSON.stringify(backup)],
    { type: "application/json" }
  );

  downloadBlob(blob, "arcade-backup.json");
};

$("backupFile").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const backup = JSON.parse(await file.text());

    if (backup.version !== 1 || !Array.isArray(backup.games)) {
      throw new Error("Invalid backup file.");
    }

    for (const oldGame of backup.games) {
      const game = {
        ...oldGame,

        cover: oldGame.cover
          ? base64ToBlob(oldGame.cover.data, oldGame.cover.type)
          : null,

        files: oldGame.files.map(f => ({
          path: f.path,
          blob: base64ToBlob(f.data, f.type)
        }))
      };

      await storeGame(game);
    }

    if (backup.settings) {
      localStorage.setItem("arcadeSettings", backup.settings);
    }

    games = await getAllGames();
    loadSettings();
    render();

    alert("Backup imported.");
  } catch (error) {
    alert("Could not import backup: " + error.message);
  }

  event.target.value = "";
};

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      resolve(reader.result.split(",")[1]);
    };

    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(data, type) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new Blob([bytes], { type });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  a.click();

  URL.revokeObjectURL(url);
}

async function init() {
  db = await openDatabase();
  games = await getAllGames();

  loadSettings();
  render();
}

init().catch(error => {
  alert("Launcher failed to start: " + error.message);
});