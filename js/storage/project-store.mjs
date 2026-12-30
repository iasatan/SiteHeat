const DATABASE_NAME = "siteheat-local";
const DATABASE_VERSION = 1;
const PROJECTS_STORE = "projects";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECTS_STORE)) {
        database.createObjectStore(PROJECTS_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open the local project database."));
    request.onblocked = () => reject(new Error("Database upgrade is blocked by another open SiteHeat tab."));
  });
}

async function runRequest(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PROJECTS_STORE, mode);
    const store = transaction.objectStore(PROJECTS_STORE);
    let request;
    try {
      request = operation(store);
    } catch (error) {
      database.close();
      reject(error);
      return;
    }
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(request.error ?? new Error("Local project database request failed."));
    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Local project database transaction failed."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Local project database transaction was aborted."));
    };
  });
}

export function saveProject(project) {
  return runRequest("readwrite", store => store.put(project));
}

export function getProject(id) {
  return runRequest("readonly", store => store.get(id));
}

export function listProjects() {
  return runRequest("readonly", store => store.getAll());
}

export function deleteProject(id) {
  return runRequest("readwrite", store => store.delete(id));
}
