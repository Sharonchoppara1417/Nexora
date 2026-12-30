const initialProjects = [
  {
    id: 1,
    name: "Nexora",
    category: "Portfolio",
    priority: "High",
    status: "In Progress",
  },
  {
    id: 2,
    name: "React Learning",
    category: "Learning",
    priority: "Medium",
    status: "In Progress",
  },
];

const initialTasks = [
  { id: 1, title: "Build dashboard", project: "Nexora", completed: true },
  { id: 2, title: "Add project management", project: "Nexora", completed: false },
  { id: 3, title: "Practice React hooks", project: "React Learning", completed: false },
];


const initialAreas = [
    {
        id: 1,
        name: "Career",
        description: "Professional growth and career development",
        category: "Professional",
    },
    {
        id: 2,
        name: "Learning",
        description: "Technical skills and continuous learning",
        category: "Personal Development",
    },
    {
        id: 3,
        name: "Personal",
        description: "Personal goals and daily responsibilities",
        category: "Personal",
    },
    {
        id: 4,
        name: "Work",
        description: "Work responsibilities and assignments",
        category: "Professional",
    },
];
const initialResources = [
  {
    id: 1,
    title: "React Documentation",
    url: "https://react.dev/",
    category: "Documentation",
  },
  {
    id: 2,
    title: "JavaScript MDN",
    url: "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
    category: "Learning",
  },
  {
    id: 3,
    title: "SAP Fiori Design Guidelines",
    url: "https://experience.sap.com/fiori-design/",
    category: "SAP Fiori",
  },
];

import { useState,useEffect,useRef } from "react";
import AnalyticsPage from "./AnalyticsPage";
import { apiRequest } from "./api";
import AttachmentSection from "./AttachmentSection";
import Auth from "./Auth";
import CalendarPage from "./CalendarPage";
import { formatShortDate, getTaskDeadlineStatus, REMINDER_OFFSET_OPTIONS, toIsoDate } from "./calendarUtils";
import GlobalSearch from "./GlobalSearch";
import KanbanPage from "./KanbanPage";
import NoteSummarizerModal from "./NoteSummarizerModal";
import ProjectPlannerModal from "./ProjectPlannerModal";
import QAssistPanel from "./QAssistPanel";
import RecycleBinPage from "./RecycleBinPage";
import RemindersModal from "./RemindersModal";
import "./App.css";

const menuItems = [
  { label: "Home" },
  { label: "Notes" },
  { label: "Projects" },
  { label: "Areas" },
  { label: "Tasks" },
  { label: "Calendar" },
  { label: "Kanban" },
  { label: "Analytics" },
  { label: "Resources" },
  { label: "Recycle Bin" },
];

const navigationIconPaths = {
  Home: ["M3 10.5 12 3l9 7.5", "M5.25 9.5v11h13.5v-11", "M9 20.5v-6h6v6"],
  Notes: ["M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2z", "M14 3.75v4h4", "M8 12h8", "M8 16h8"],
  Projects: ["M3.75 8h16.5v11.25H3.75z", "M8 8V5.75h8V8", "M3.75 12h16.5", "M10 12v2h4v-2"],
  Areas: ["M4 4h6v6H4z", "M14 4h6v6h-6z", "M4 14h6v6H4z", "M14 14h6v6h-6z"],
  Tasks: ["M4.5 5.5h2v2h-2z", "M10 6.5h9.5", "M4.5 11h2v2h-2z", "M10 12h9.5", "M4.5 16.5h2v2h-2z", "M10 17.5h9.5"],
  Calendar: ["M4 5.5h16v14.5H4z", "M4 9.5h16", "M8 3.5v4", "M16 3.5v4"],
  Kanban: ["M4 4h4.5v16H4z", "M10.25 4h4.5v11h-4.5z", "M16.5 4H21v14h-4.5z"],
  Analytics: ["M4 19h16", "M6.5 16V11", "M11.5 16V7", "M16.5 16V4"],
  Resources: ["M6 4h12v16l-6-3.5L6 20z"],
  "Recycle Bin": ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13", "M10 11v6", "M14 11v6"],
  Settings: ["M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z", "M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.6 2.77-.1-.03a1.7 1.7 0 0 0-1.8.43l-.06.06h-3.2l-.02-.1a1.7 1.7 0 0 0-1.22-1.34l-.09-.03-1.6-2.77.07-.08a1.7 1.7 0 0 0 .35-1.84l-.04-.1v-3.2l.1-.03a1.7 1.7 0 0 0 1.23-1.33l.02-.1h3.2l.07.07a1.7 1.7 0 0 0 1.8.42l.1-.03 1.6 2.77-.07.08A1.7 1.7 0 0 0 19.4 15z"],
};

function NavigationIcon({ label }) {
  return (
    <svg
      className="nav-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {navigationIconPaths[label].map((path) => (
        <path key={path} d={path} />
      ))}
    </svg>
  );
}

const workspaceStorageKeys = [
  "researchflow_notes",
  "researchflow_projects",
  "researchflow_tasks",
  "researchflow_areas",
  "researchflow_resources",
  "researchflow_messages",
  "researchflow_username",
  "researchflow_theme",
];

function readStoredArray(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    if (stored === null) return fallback;
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function readLegacyWorkspace() {
  const profile = localStorage.getItem("researchflow_username") || "User";
  const theme = localStorage.getItem("researchflow_theme") || "dark";

  return {
    payload: {
      notes: readStoredArray("researchflow_notes", []),
      projects: readStoredArray("researchflow_projects", initialProjects),
      tasks: readStoredArray("researchflow_tasks", initialTasks),
      areas: readStoredArray("researchflow_areas", initialAreas),
      resources: readStoredArray("researchflow_resources", initialResources),
      messages: readStoredArray("researchflow_messages", []),
      settings: { profile, theme },
    },
  };
}

function clearLegacyWorkspace() {
  workspaceStorageKeys.forEach((key) => localStorage.removeItem(key));
}

function App() {
    const [authenticatedUser, setAuthenticatedUser] = useState(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [authConnectionError, setAuthConnectionError] = useState("");
  const [authRetry, setAuthRetry] = useState(0);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [activePage, setActivePage] = useState("Home");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isRemindersOpen, setIsRemindersOpen] = useState(false);
  const [summarizingNote, setSummarizingNote] = useState(null);
  const [isPlannerOpen, setIsPlannerOpen] = useState(false);
  const [formErrors, setFormErrors] = useState({});
  const [toast, setToast] = useState({
  message: "",
  type: "success",
});
  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: "",
    message: "",
    onConfirm: null,
  });
  const confirmDialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const [displayName, setDisplayName] = useState(() => {
  return localStorage.getItem("researchflow_username") || "User";
});

const [theme, setTheme] = useState(() => {
  return localStorage.getItem("researchflow_theme") || "dark";
});
const [timezone, setTimezone] = useState("UTC");
const [reminders, setReminders] = useState([]);
const [attachments, setAttachments] = useState([]);

const [profileInput, setProfileInput] = useState(() => {
  return localStorage.getItem("researchflow_username") || "User";
});
  const [notes, setNotes] = useState(() => readStoredArray("researchflow_notes", []));

const [editingNoteId, setEditingNoteId] = useState(null);
const [noteEditValue, setNoteEditValue] = useState("");
const [noteEditContent, setNoteEditContent] = useState("");
const [projects, setProjects] = useState(() => readStoredArray("researchflow_projects", initialProjects));
const [tasks, setTasks] = useState(() => readStoredArray("researchflow_tasks", initialTasks));
const [projectName, setProjectName] = useState("");
const [projectCategory, setProjectCategory] = useState("Work");
const [projectPriority, setProjectPriority] = useState("Medium");
const [editingProjectId, setEditingProjectId] = useState(null);
const [isProjectFormOpen, setIsProjectFormOpen] = useState(false);
const [areaName, setAreaName] = useState("");
const [areaDescription, setAreaDescription] = useState("");
const [areaCategory, setAreaCategory] = useState("Professional");

const [editingAreaId, setEditingAreaId] = useState(null);
const [isEditingArea, setIsEditingArea] = useState(false);

const [resources, setResources] = useState(() => readStoredArray("researchflow_resources", initialResources));

const [resourceTitle, setResourceTitle] = useState("");
const [resourceUrl, setResourceUrl] = useState("");
const [resourceCategory, setResourceCategory] = useState("Learning");

const [editingResourceId, setEditingResourceId] = useState(null);
const [searchResource, setSearchResource] = useState("");
const [filterResourceCategory, setFilterResourceCategory] = useState("All");

const [taskTitle, setTaskTitle] = useState("");
const [taskProject, setTaskProject] = useState(initialProjects[0]?.id || "");
const [taskDueDate, setTaskDueDate] = useState("");
const [taskReminderOffset, setTaskReminderOffset] = useState("");
const [taskRecurrenceFreq, setTaskRecurrenceFreq] = useState("");
const [taskRecurrenceInterval, setTaskRecurrenceInterval] = useState(1);
const [taskRecurrenceEndDate, setTaskRecurrenceEndDate] = useState("");
const [isTaskFormOpen, setIsTaskFormOpen] = useState(false);
  const [captureType, setCaptureType] = useState("Web");
  const [captureValue, setCaptureValue] = useState("");
  const captureInputRef = useRef(null);
  const [chatInput, setChatInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [areas, setAreas] = useState(() => readStoredArray("researchflow_areas", initialAreas));
  const [messages, setMessages] = useState(() => readStoredArray("researchflow_messages", []));
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [isLoadingConversation, setIsLoadingConversation] = useState(false);
  const [chatError, setChatError] = useState("");
  const [failedChatPrompt, setFailedChatPrompt] = useState("");
  const [isLoadingWorkspace, setIsLoadingWorkspace] = useState(true);
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceRetry, setWorkspaceRetry] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const mutationLockRef = useRef(false);
// Check whether the user is already logged in
useEffect(() => {
  let cancelled = false;

  async function checkSession() {
    setIsCheckingAuth(true);
    setAuthConnectionError("");

    try {
      const result = await apiRequest("/auth/me");

      if (!cancelled) {
        setAuthenticatedUser(result?.user || null);
      }
    } catch (error) {
      if (!cancelled) {
        setAuthenticatedUser(null);
        if (error?.isNetworkError || (error?.status && error.status >= 500)) {
          setAuthConnectionError(error.message);
        }
      }
    } finally {
      if (!cancelled) {
        setIsCheckingAuth(false);
      }
    }
  }

  checkSession();

  return () => {
    cancelled = true;
  };
}, [authRetry]);

 // Automatically hide toast notifications
useEffect(() => {
  if (!toast.message) return;

  const timer = setTimeout(() => {
    setToast({
      message: "",
      type: "success",
    });
  }, 3000);

  return () => clearTimeout(timer);
}, [toast.message]);

useEffect(() => {
  let cancelled = false;

  async function loadWorkspace() {
    if (!authenticatedUser) {
  setIsLoadingWorkspace(false);
  return;
}
    setIsLoadingWorkspace(true);
    setWorkspaceError("");

    try {
      let workspace = await apiRequest("/workspace");
      if (workspace.needsImport) {
        const legacy = readLegacyWorkspace();
        const migration = await apiRequest("/workspace/import", {
          method: "POST",
          body: legacy.payload,
        });

        if (migration.imported) {
          clearLegacyWorkspace();
        }
        workspace = await apiRequest("/workspace");
      } else {
        const hasLegacyData = workspaceStorageKeys.some(
          (key) => localStorage.getItem(key) !== null
        );
        if (hasLegacyData) {
          showToast(
            "The database already contains data. Existing browser data was left untouched.",
            "info"
          );
        }
      }

      if (cancelled) return;
      setProjects(workspace.projects);
      setTasks(workspace.tasks);
      setNotes(workspace.notes);
      setAreas(workspace.areas);
      setResources(workspace.resources);
      setReminders(workspace.reminders || []);
      setAttachments(workspace.attachments || []);
      setConversations(workspace.conversations || []);
      setActiveConversationId(workspace.activeConversationId ?? null);
      setMessages(workspace.messages || []);
      setChatError("");
      setFailedChatPrompt("");
      setDisplayName(workspace.settings.profile);
      setProfileInput(workspace.settings.profile);
      setTheme(workspace.settings.theme);
      setTimezone(workspace.settings.timezone || "UTC");
      setTaskProject(workspace.projects[0]?.id || "");
    } catch (error) {
      if (cancelled) return;
      if (error?.status === 401) {
        resetSessionState();
        return;
      }
      setWorkspaceError(error.message);
      showToast(`Unable to load saved workspace: ${error.message}`, "error");
    } finally {
      if (!cancelled) setIsLoadingWorkspace(false);
    }
  }

  loadWorkspace();
  return () => {
    cancelled = true;
  };
  }, [authenticatedUser, workspaceRetry]);


useEffect(() => {
  if (!confirmDialog.isOpen) return undefined;

  const dialog = confirmDialogRef.current;
  previousFocusRef.current = document.activeElement;
  dialog?.querySelector("[data-dialog-initial-focus]")?.focus();

  function handleDialogKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirmDialog();
      return;
    }

    if (event.key !== "Tab" || !dialog) return;

    const focusableElements = dialog.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    const firstElement = focusableElements[0];
    const lastElement = focusableElements[focusableElements.length - 1];

    if (!firstElement) {
      event.preventDefault();
      dialog.focus();
    } else if (
      event.shiftKey &&
      (document.activeElement === firstElement || !dialog.contains(document.activeElement))
    ) {
      event.preventDefault();
      lastElement.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === lastElement || !dialog.contains(document.activeElement))
    ) {
      event.preventDefault();
      firstElement.focus();
    }
  }

  document.addEventListener("keydown", handleDialogKeyDown);

  return () => {
    document.removeEventListener("keydown", handleDialogKeyDown);
    if (previousFocusRef.current?.isConnected) {
      previousFocusRef.current.focus();
    }
  };
}, [confirmDialog.isOpen]);

useEffect(() => {
  if (!authenticatedUser) return undefined;

  function handleGlobalShortcut(event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      if (confirmDialog.isOpen) return;
      event.preventDefault();
      setIsSearchOpen((open) => !open);
    }
  }

  document.addEventListener("keydown", handleGlobalShortcut);
  return () => document.removeEventListener("keydown", handleGlobalShortcut);
}, [authenticatedUser, confirmDialog.isOpen]);


function validateText(value, fieldName, minLength = 2) {
  const trimmedValue = value.trim();

  if (!trimmedValue) {
    setFormErrors((prev) => ({
      ...prev,
      [fieldName]: `${fieldName} is required.`,
    }));
    return false;
  }

  if (trimmedValue.length < minLength) {
    setFormErrors((prev) => ({
      ...prev,
      [fieldName]: `${fieldName} must contain at least ${minLength} characters.`,
    }));
    return false;
  }

  setFormErrors((prev) => ({
    ...prev,
    [fieldName]: "",
  }));

  return true;
}

function clearFormError(fieldName) {
  setFormErrors((prev) => ({
    ...prev,
    [fieldName]: "",
  }));
}
function showToast(message, type = "success") {
  setToast({
    message,
    type,
  });
}

async function runMutation(action) {
  if (mutationLockRef.current) return false;
  if (isLoadingWorkspace) {
    showToast("The workspace is still loading. Please try again.", "info");
    return false;
  }
  if (workspaceError) {
    showToast("The backend is unavailable. Reconnect before changing saved data.", "error");
    return false;
  }

  mutationLockRef.current = true;
  setIsSaving(true);
  try {
    await action();
    return true;
  } catch (error) {
    if (error?.status === 401) {
      resetSessionState();
      showToast("Your session expired. Please log in again.", "error");
      return false;
    }
    showToast(error.message, "error");
    return false;
  } finally {
    mutationLockRef.current = false;
    setIsSaving(false);
  }
}

function openConfirmDialog(title, message, onConfirm) {
  setConfirmDialog({
    isOpen: true,
    title,
    message,
    onConfirm,
  });
}

function closeConfirmDialog() {
  setConfirmDialog((prev) => ({
    ...prev,
    isOpen: false,
    onConfirm: null,
  }));
}


async function addProject(event) {
  event.preventDefault();

  const isEditing = editingProjectId !== null;

  /*if (!projectName.trim()) return;*/
  if (!validateText(projectName, "Project name")) return;
  const projectData = {
    name: projectName.trim(),
    category: projectCategory,
    priority: projectPriority,
  };
  const projectId = editingProjectId;

  await runMutation(async () => {
    const savedProject = projectId === null
      ? await apiRequest("/projects", { method: "POST", body: projectData })
      : await apiRequest(`/projects/${projectId}`, { method: "PUT", body: projectData });

    if (projectId === null) {
      setProjects((prevProjects) => [...prevProjects, savedProject]);
      if (!taskProject) setTaskProject(savedProject.id);
    } else {
      setProjects((prevProjects) =>
        prevProjects.map((project) => project.id === projectId ? savedProject : project)
      );
      setTasks((prevTasks) =>
        prevTasks.map((task) => task.projectId === projectId
          ? { ...task, project: savedProject.name }
          : task
        )
      );
    }

    resetProjectForm();
    showToast(isEditing ? "Project updated successfully!" : "Project added successfully!");
  });
}


function startEditProject(project) {
  setProjectName(project.name);
  setProjectCategory(project.category);
  setProjectPriority(project.priority);
  setEditingProjectId(project.id);
}

function deleteProject(projectId) {
  openConfirmDialog(
    "Delete project",
    "Are you sure you want to delete this project?",
    () => {
      void runMutation(async () => {
        await apiRequest(`/projects/${projectId}`, { method: "DELETE" });
        setProjects((prevProjects) =>
          prevProjects.filter((project) => project.id !== projectId)
        );
        setTasks((prevTasks) =>
          prevTasks.filter((task) => task.projectId !== projectId)
        );

        if (editingProjectId === projectId) resetProjectForm();
        if (Number(taskProject) === projectId) {
          setTaskProject(projects.find((project) => project.id !== projectId)?.id || "");
        }
        showToast("Project deleted successfully!", "success");
      });
    }
  );
}

function resetProjectForm() {
  setProjectName("");
  setProjectCategory("Work");
  setProjectPriority("Medium");
  setEditingProjectId(null);
}


async function addArea(event) {
  event.preventDefault();


  const isEditing = isEditingArea;
  /*if (!areaName.trim()) return;*/
  if (!validateText(areaName, "Area name")) return;

  const areaData = {
    name: areaName.trim(),
    description: areaDescription.trim(),
    category: areaCategory,
  };
  const areaId = editingAreaId;

  await runMutation(async () => {
    const savedArea = areaId === null
      ? await apiRequest("/areas", { method: "POST", body: areaData })
      : await apiRequest(`/areas/${areaId}`, { method: "PUT", body: areaData });
    setAreas((prevAreas) => areaId === null
      ? [...prevAreas, savedArea]
      : prevAreas.map((area) => area.id === areaId ? savedArea : area)
    );
    setAreaName("");
    setAreaDescription("");
    setAreaCategory("Professional");
    setEditingAreaId(null);
    setIsEditingArea(false);
    showToast(isEditing ? "Area updated successfully!" : "Area added successfully!");
  });
}
function startEditArea(area) {
  setAreaName(area.name);
  setAreaDescription(area.description);
  setAreaCategory(area.category);

  setEditingAreaId(area.id);
  setIsEditingArea(true);
}
function deleteArea(areaId) {
  openConfirmDialog(
    "Delete area",
    "Are you sure you want to delete this area? This action cannot be undone.",
    () => {
      void runMutation(async () => {
        await apiRequest(`/areas/${areaId}`, { method: "DELETE" });
        setAreas((prevAreas) => prevAreas.filter((area) => area.id !== areaId));
        if (editingAreaId === areaId) {
          setAreaName("");
          setAreaDescription("");
          setAreaCategory("Professional");
          setEditingAreaId(null);
          setIsEditingArea(false);
        }
        showToast("Area deleted successfully!", "success");
      });
    }
  );
}

async function saveResource(event) {
  event.preventDefault();

  const isEditing = editingResourceId !== null;

  /*if (!resourceTitle.trim() || !resourceUrl.trim()) return;*/
  if (!validateText(resourceTitle, "Resource title")) return;

try {
  const parsedUrl = new URL(resourceUrl.trim());

  if (!["http:", "https:"].includes(parsedUrl.protocol)) {
    throw new Error("Invalid URL");
  }
} catch {
  setFormErrors((prev) => ({
    ...prev,
    "Resource URL": "Enter a valid URL starting with https:// or http://.",
  }));
  return;
}
clearFormError("Resource URL");

  const resourceData = {
    title: resourceTitle.trim(),
    url: resourceUrl.trim(),
    category: resourceCategory,
  };
  const resourceId = editingResourceId;

  await runMutation(async () => {
    const savedResource = resourceId === null
      ? await apiRequest("/resources", { method: "POST", body: resourceData })
      : await apiRequest(`/resources/${resourceId}`, { method: "PUT", body: resourceData });
    setResources((prevResources) => resourceId === null
      ? [...prevResources, savedResource]
      : prevResources.map((resource) => resource.id === resourceId ? savedResource : resource)
    );
    resetResourceForm();
    showToast(isEditing ? "Resource updated successfully!" : "Resource added successfully!");
  });
}

function startEditResource(resource) {
  setResourceTitle(resource.title);
  setResourceUrl(resource.url);
  setResourceCategory(resource.category);
  setEditingResourceId(resource.id);
}

function deleteResource(resourceId) {
  openConfirmDialog(
    "Delete resource",
    "Are you sure you want to delete this resource?",
    () => {
      void runMutation(async () => {
        await apiRequest(`/resources/${resourceId}`, { method: "DELETE" });
        setResources((prevResources) =>
          prevResources.filter((resource) => resource.id !== resourceId)
        );
        if (editingResourceId === resourceId) resetResourceForm();
        showToast("Resource deleted successfully!", "success");
      });
    }
  );
}

function resetResourceForm() {
  setResourceTitle("");
  setResourceUrl("");
  setResourceCategory("Learning");
  setEditingResourceId(null);
}


async function saveProfile(event) {
  event.preventDefault();

  const name = profileInput.trim();

  /*if (!name) return;*/
  if (!validateText(name, "Profile name")) return;

  await runMutation(async () => {
    const settings = await apiRequest("/settings", {
      method: "PUT",
      body: { profile: name },
    });
    setDisplayName(settings.profile);
    setProfileInput(settings.profile);
    showToast("Profile updated successfully!", "success");
  });
}

async function changeTheme(newTheme) {
  await runMutation(async () => {
    const settings = await apiRequest("/settings", {
      method: "PUT",
      body: { theme: newTheme },
    });
    setTheme(settings.theme);
  });
}

async function changeTimezone(nextTimezone) {
  await runMutation(async () => {
    const settings = await apiRequest("/settings", {
      method: "PUT",
      body: { timezone: nextTimezone },
    });
    setTimezone(settings.timezone || "UTC");
    const updatedReminders = await apiRequest("/reminders");
    setReminders(updatedReminders || []);
    showToast("Timezone updated!", "success");
  });
}

function exportWorkspace() {
  const workspaceData = {
    profile: displayName,
    theme: theme,
    notes,
    projects,
    tasks,
    areas,
    resources,
    messages,
    exportedAt: new Date().toISOString(),
  };

  const file = new Blob(
    [JSON.stringify(workspaceData, null, 2)],
    { type: "application/json" }
  );

  const url = URL.createObjectURL(file);
  const link = document.createElement("a");

  link.href = url;
  link.download = "researchflow-backup.json";
  link.click();

  URL.revokeObjectURL(url);
   showToast("Workspace exported successfully!", "success");
}

function resetWorkspace() {
  openConfirmDialog(
    "Reset workspace",
    "Are you sure? This will permanently delete all your saved Nexora data.",
    () => {
      void runMutation(async () => {
        const workspace = await apiRequest("/workspace/reset", {
          method: "POST",
          body: {
            projects: initialProjects,
            tasks: initialTasks,
            notes: [],
            areas: initialAreas,
            resources: initialResources,
          },
        });

        setNotes(workspace.notes);
        setProjects(workspace.projects);
        setTasks(workspace.tasks);
        setAreas(workspace.areas);
        setResources(workspace.resources);
        setConversations(workspace.conversations || []);
        setActiveConversationId(workspace.activeConversationId ?? null);
        setMessages(workspace.messages || []);
        setChatError("");
        setFailedChatPrompt("");
        setDisplayName(workspace.settings.profile);
        setProfileInput(workspace.settings.profile);
        setTheme(workspace.settings.theme);
        setTaskProject(workspace.projects[0]?.id || "");

        setProjectName("");
        setAreaName("");
        setAreaDescription("");
        setResourceTitle("");
        setResourceUrl("");
        setTaskTitle("");
        setTaskDueDate("");
        setTaskReminderOffset("");
        setTaskRecurrenceFreq("");
        setTaskRecurrenceInterval(1);
        setTaskRecurrenceEndDate("");
        setReminders([]);
        setAttachments([]);
        setChatInput("");
        setCaptureValue("");
        setEditingProjectId(null);
        setEditingAreaId(null);
        setIsEditingArea(false);
        setEditingResourceId(null);
        setFormErrors({});
        clearLegacyWorkspace();
        showToast("Nexora workspace has been reset!", "success");
      });
    }
  );
}
async function addTask(event) {
  event.preventDefault();

 /* if (!taskTitle.trim()) return;*/
  if (!validateText(taskTitle, "Task title")) return;

  if (projects.length === 0) {
    setFormErrors((prev) => ({
      ...prev,
      "Task project": "Create a project before adding a task.",
    }));
    return;
  }

  if (taskReminderOffset !== "" && !taskDueDate) {
    setFormErrors((prev) => ({
      ...prev,
      "Task reminder": "Select a due date before setting a reminder.",
    }));
    return;
  }
  if (taskRecurrenceFreq && !taskDueDate) {
    setFormErrors((prev) => ({
      ...prev,
      "Task recurrence": "Select a start/due date for recurring tasks.",
    }));
    return;
  }
  if (taskRecurrenceFreq && taskRecurrenceEndDate && taskRecurrenceEndDate < taskDueDate) {
    setFormErrors((prev) => ({
      ...prev,
      "Task recurrence": "Recurrence end date must be on or after the start date.",
    }));
    return;
  }

  const taskData = {
    title: taskTitle.trim(),
    projectId: Number(taskProject),
    completed: false,
    dueDate: taskDueDate || null,
    reminderOffsetMinutes: taskReminderOffset === "" ? null : Number(taskReminderOffset),
    recurrence: taskRecurrenceFreq
      ? {
          frequency: taskRecurrenceFreq,
          intervalCount: Number(taskRecurrenceInterval) || 1,
          startDate: taskDueDate,
          endDate: taskRecurrenceEndDate || null,
          status: "active",
        }
      : null,
  };

  await runMutation(async () => {
    const savedTask = await apiRequest("/tasks", { method: "POST", body: taskData });
    if (taskRecurrenceFreq) {
      const workspace = await apiRequest("/workspace");
      setTasks(workspace.tasks);
      setReminders(workspace.reminders || []);
    } else {
      setTasks((prevTasks) => [...prevTasks, savedTask]);
      if (taskReminderOffset !== "") {
        const updatedReminders = await apiRequest("/reminders");
        setReminders(updatedReminders || []);
      }
    }
    setTaskTitle("");
    setTaskDueDate("");
    setTaskReminderOffset("");
    setTaskRecurrenceFreq("");
    setTaskRecurrenceInterval(1);
    setTaskRecurrenceEndDate("");
    clearFormError("Task title");
    clearFormError("Task project");
    clearFormError("Task reminder");
    clearFormError("Task recurrence");
  });
}

async function updateRecurrenceStatus(recurrenceId, status) {
  await runMutation(async () => {
    await apiRequest(`/recurrences/${recurrenceId}`, {
      method: "PUT",
      body: { status },
    });
    const workspace = await apiRequest("/workspace");
    setTasks(workspace.tasks);
    setReminders(workspace.reminders || []);
    showToast(`Recurrence ${status}.`, "success");
  });
}

async function toggleSkipTask(task) {
  await runMutation(async () => {
    const updated = await apiRequest(`/tasks/${task.id}`, {
      method: "PUT",
      body: { isSkipped: !task.isSkipped },
    });
    setTasks((prev) => prev.map((item) => (item.id === task.id ? updated : item)));
    const updatedReminders = await apiRequest("/reminders");
    setReminders(updatedReminders || []);
  });
}

async function updateReminderStatus(reminderId, status) {
  await runMutation(async () => {
    await apiRequest(`/reminders/${reminderId}`, {
      method: "PUT",
      body: { status },
    });
    const updatedReminders = await apiRequest("/reminders");
    setReminders(updatedReminders || []);
    showToast(status === "handled" ? "Reminder marked as handled." : "Reminder dismissed.", "success");
  });
}

async function refreshWorkspaceCollections() {
  const workspace = await apiRequest("/workspace");
  setProjects(workspace.projects);
  setTasks(workspace.tasks);
  setNotes(workspace.notes);
  setAreas(workspace.areas);
  setResources(workspace.resources);
  setReminders(workspace.reminders || []);
  setAttachments(workspace.attachments || []);
}

function handleAttachmentUploaded(attachment) {
  setAttachments((prev) => [attachment, ...prev]);
}

function handleAttachmentDeleted(attachmentId) {
  setAttachments((prev) => prev.filter((item) => item.id !== attachmentId));
}

function deleteTask(taskId) {
  openConfirmDialog(
    "Delete task",
    "Move this task to the Recycle Bin?",
    () => {
      void runMutation(async () => {
        await apiRequest(`/tasks/${taskId}`, { method: "DELETE" });
        setTasks((prev) => prev.filter((item) => item.id !== taskId));
        setReminders((prev) => prev.filter((item) => item.taskId !== taskId));
        showToast("Task moved to Recycle Bin.", "success");
      });
    },
  );
}

async function createTaskFromCalendar(taskData) {
  return runMutation(async () => {
    const savedTask = await apiRequest("/tasks", { method: "POST", body: taskData });
    setTasks((prevTasks) => [...prevTasks, savedTask]);
    showToast("Task scheduled successfully!", "success");
  });
}

async function updateTaskFromCalendar(taskId, updates) {
  return runMutation(async () => {
    const savedTask = await apiRequest(`/tasks/${taskId}`, {
      method: "PUT",
      body: updates,
    });
    setTasks((prevTasks) =>
      prevTasks.map((item) => (item.id === taskId ? savedTask : item)),
    );
    showToast("Task deadline updated!", "success");
  });
}

function toggleTask(taskId) {
  const task = tasks.find((item) => item.id === taskId);
  if (!task) return;

  void runMutation(async () => {
    const savedTask = await apiRequest(`/tasks/${taskId}`, {
      method: "PUT",
      body: { completed: !task.completed },
    });
    setTasks((prevTasks) =>
      prevTasks.map((item) => item.id === taskId ? savedTask : item)
    );
  });
}

async function saveCapture() {
  if (!validateText(captureValue, "Capture input")) return;

  const note = {
    title: captureValue.trim(),
    category: captureType === "Web" ? "Resources" : "Personal",
    date: "Today",
    color: "blue",
  };

  await runMutation(async () => {
    const savedNote = await apiRequest("/notes", { method: "POST", body: note });
    setNotes((prevNotes) => [savedNote, ...prevNotes]);
    setCaptureValue("");
    clearFormError("Capture input");
    showToast("Saved to your Nexora workspace!", "success");
  });
}


function startEditNote(note) {
  setEditingNoteId(note.id);
  setNoteEditValue(note.title);
  setNoteEditContent(note.content || "");
}

function cancelEditNote() {
  setEditingNoteId(null);
  setNoteEditValue("");
  setNoteEditContent("");
}

async function saveNoteEdit() {
  if (!validateText(noteEditValue, "Note title")) return;

  const updated = await runMutation(async () => {
    const savedNote = await apiRequest(`/notes/${editingNoteId}`, {
      method: "PUT",
      body: { title: noteEditValue.trim(), content: noteEditContent },
    });

    setNotes((prevNotes) =>
      prevNotes.map((note) =>
        note.id === editingNoteId ? savedNote : note
      )
    );

    cancelEditNote();
    showToast("Note updated successfully!", "success");
  });

  return updated;
}

async function createNoteFromSummary(notePayload) {
  return runMutation(async () => {
    const savedNote = await apiRequest("/notes", {
      method: "POST",
      body: notePayload,
    });
    setNotes((prevNotes) => [savedNote, ...prevNotes]);
    showToast("Summary saved as a new note!", "success");
  });
}

async function createTasksFromSummary(taskItems) {
  return runMutation(async () => {
    const created = [];
    for (const item of taskItems) {
      const savedTask = await apiRequest("/tasks", {
        method: "POST",
        body: item,
      });
      created.push(savedTask);
    }
    setTasks((prev) => [...prev, ...created]);
    showToast(`Created ${created.length} ${created.length === 1 ? "task" : "tasks"} from summary!`, "success");
  });
}

function deleteNote(noteId) {
  openConfirmDialog(
    "Delete Note",
    "Are you sure you want to delete this note? This action cannot be undone.",
    async () => {
      const deleted = await runMutation(async () => {
        await apiRequest(`/notes/${noteId}`, {
          method: "DELETE",
        });

        setNotes((prevNotes) =>
          prevNotes.filter((note) => note.id !== noteId)
        );

        showToast("Note deleted successfully!", "success");
      });

      if (deleted) {
        closeConfirmDialog();
      }
    }
  );
}


function openNoteCapture() {
  setCaptureType("Note");
  captureInputRef.current?.focus();
}
 
function clearAllConversations() {
  openConfirmDialog(
    "Clear QAssist conversations",
    "Delete all saved QAssist conversations? This cannot be undone.",
    () => {
      void runMutation(async () => {
        await apiRequest("/messages", { method: "DELETE" });
        setConversations([]);
        setActiveConversationId(null);
        setMessages([]);
        setChatError("");
        setFailedChatPrompt("");
        showToast("All QAssist conversations cleared.", "success");
      });
    },
  );
}

async function selectConversation(conversationId) {
  if (isLoading || isLoadingConversation) return;
  setIsLoadingConversation(true);
  setChatError("");
  setFailedChatPrompt("");
  try {
    const data = await apiRequest(`/conversations/${conversationId}`);
    setActiveConversationId(data.conversation.id);
    setMessages(data.messages || []);
  } catch (error) {
    if (error?.status === 401) {
      resetSessionState();
      showToast("Your session expired. Please log in again.", "error");
      return;
    }
    showToast(error.message || "Unable to load conversation.", "error");
  } finally {
    setIsLoadingConversation(false);
  }
}

async function renameConversation(conversationId, title) {
  return runMutation(async () => {
    const updated = await apiRequest(`/conversations/${conversationId}`, {
      method: "PUT",
      body: { title },
    });
    setConversations((prev) =>
      prev.map((item) => (item.id === conversationId ? updated : item)),
    );
    showToast("Conversation renamed.", "success");
  });
}

function deleteConversation(conversation) {
  openConfirmDialog(
    "Delete conversation",
    `Delete "${conversation.title}" and its messages? This cannot be undone.`,
    () => {
      void runMutation(async () => {
        await apiRequest(`/conversations/${conversation.id}`, { method: "DELETE" });
        const remaining = conversations.filter((item) => item.id !== conversation.id);
        setConversations(remaining);

        if (activeConversationId === conversation.id) {
          if (remaining.length > 0) {
            const nextId = remaining[0].id;
            const nextData = await apiRequest(`/conversations/${nextId}`);
            setActiveConversationId(nextData.conversation.id);
            setMessages(nextData.messages || []);
          } else {
            setActiveConversationId(null);
            setMessages([]);
          }
          setChatError("");
          setFailedChatPrompt("");
        }
        showToast("Conversation deleted.", "success");
      });
    },
  );
}

async function sendMessage(overrideQuestion) {
    const raw = typeof overrideQuestion === "string" ? overrideQuestion : chatInput;
    const question = raw.trim();

    if (!question || isLoading || isLoadingConversation) return;
    if (isLoadingWorkspace || workspaceError) {
        showToast(
            workspaceError || "The workspace is still loading. Please try again.",
            "error"
        );
        return;
    }

    const optimisticId = `pending-${Date.now()}`;
    setChatError("");
    setFailedChatPrompt("");
    setMessages((prev) => [
        ...prev,
        { id: optimisticId, type: "user", text: question }
    ]);

    if (typeof overrideQuestion !== "string") {
      setChatInput("");
    }
    setIsLoading(true);

    try {
        const targetConversationId = activeConversationId;
        const data = await apiRequest("/chat", {
            method: "POST",
            body: {
              message: question,
              conversationId: targetConversationId,
              newConversation: targetConversationId === null,
              includeConversation: true,
            },
        });

        setMessages((prev) => [
            ...prev,
            {
                id: `assistant-${Date.now()}`,
                type: "assistant",
                text: data.reply,
                references: data.references || [],
            }
        ]);

        if (data.conversation) {
          setActiveConversationId(data.conversation.id);
          setConversations((prev) => {
            const others = prev.filter((item) => item.id !== data.conversation.id);
            return [data.conversation, ...others];
          });
        }
    } catch (error) {
        console.error("Chat Error:", error?.message || "Unknown error");
        setMessages((prev) => prev.filter((item) => item.id !== optimisticId));
        if (error?.status === 401) {
          resetSessionState();
          showToast("Your session expired. Please log in again.", "error");
          return;
        }
        const message = error?.message || "QAssist could not complete your request.";
        setChatError(message);
        setFailedChatPrompt(question);
        showToast(message, "error");
    } finally {
        setIsLoading(false);
    }
}


  


  const openTasks = tasks.filter((task) => !task.completed);
  const completedTasks = tasks.length - openTasks.length;
  const stats = [
    {
      icon: "Projects",
      label: "Projects",
      value: projects.length,
      detail: projects.length === 1 ? "project in your workspace" : "projects in your workspace",
      destination: "Projects",
    },
    {
      icon: "Tasks",
      label: "Open tasks",
      value: openTasks.length,
      detail: tasks.length === 0
        ? "no tasks yet"
        : `${completedTasks} of ${tasks.length} completed`,
      destination: "Tasks",
    },
    {
      icon: "Notes",
      label: "Notes",
      value: notes.length,
      detail: notes.length === 1 ? "saved note" : "saved notes",
      destination: "Notes",
    },
    {
      icon: "Resources",
      label: "Resources",
      value: resources.length,
      detail: resources.length === 1 ? "saved resource" : "saved resources",
      destination: "Resources",
    },
  ];
const filteredResources = resources.filter((resource) => {
  const matchesSearch = resource.title
    .toLowerCase()
    .includes(searchResource.toLowerCase());

  const matchesCategory =
    filterResourceCategory === "All" ||
    resource.category === filterResourceCategory;

  return matchesSearch && matchesCategory;
});


  const activeRemindersCount = reminders.filter((item) => item.status === "pending").length;
  const overdueRemindersCount = reminders.filter((item) => item.isOverdue).length;

  function resetSessionState() {
  setAuthenticatedUser(null);
  setActivePage("Home");
  setIsMobileNavOpen(false);
  setIsSidebarCollapsed(false);
  setIsSearchOpen(false);
  setIsRemindersOpen(false);
  setProjects([]);
  setTasks([]);
  setNotes([]);
  setAreas([]);
  setResources([]);
  setReminders([]);
  setAttachments([]);
  setMessages([]);
  setConversations([]);
  setActiveConversationId(null);
  setChatError("");
  setFailedChatPrompt("");
  setDisplayName("User");
  setProfileInput("User");
  setTheme("dark");
  setTimezone("UTC");
  setTaskProject("");
  setTaskDueDate("");
  setTaskReminderOffset("");
  setTaskRecurrenceFreq("");
  setTaskRecurrenceInterval(1);
  setTaskRecurrenceEndDate("");
  setWorkspaceError("");
  setFormErrors({});
  setEditingProjectId(null);
  setEditingAreaId(null);
  setIsEditingArea(false);
  setEditingResourceId(null);
  setEditingNoteId(null);
  setNoteEditValue("");
  closeConfirmDialog();
}

function handleSelectSearchResult(item) {
  setIsSearchOpen(false);
  setIsMobileNavOpen(false);
  if (item.groupKey === "resources") {
    setSearchResource("");
    setFilterResourceCategory("All");
  }
  setActivePage(item.page);
}

const isMacPlatform =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");

async function handleLogout() {
  if (isLoggingOut) return;
  setIsLoggingOut(true);
  try {
    await apiRequest("/auth/logout", { method: "POST" });
    resetSessionState();
  } catch (error) {
    if (error?.status === 401) {
      resetSessionState();
      return;
    }
    showToast(error.message || "Unable to log out.", "error");
  } finally {
    setIsLoggingOut(false);
  }
}

if (isCheckingAuth) {
  return (
    <div className="auth-page" role="status">
      <div className="auth-card">
        <h1>Nexora</h1>
        <p className="auth-subtitle">Checking login session...</p>
      </div>
    </div>
  );
}

if (!authenticatedUser) {
  return (
    <Auth
      connectionError={authConnectionError}
      onRetryConnection={() => setAuthRetry((count) => count + 1)}
      onAuthenticated={(user) => {
        setAuthConnectionError("");
        setAuthenticatedUser(user);
      }}
    />
  );
}
  return (
  
      <div className={`app-shell ${theme}-theme ${isSidebarCollapsed ? "sidebar-collapsed" : ""}`}>
        <a className="skip-link" href="#main-content">Skip to main content</a>
        {toast.message && (
  <div
    className={`toast-message ${toast.type}`}
    role={toast.type === "error" ? "alert" : "status"}
    aria-atomic="true"
  >
    {toast.message}
  </div>
)}
        {confirmDialog.isOpen && (
          <div className="confirm-dialog-overlay" onClick={closeConfirmDialog}>
            <section
              className="confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-dialog-title"
              aria-describedby="confirm-dialog-message"
              tabIndex="-1"
              ref={confirmDialogRef}
              onClick={(event) => event.stopPropagation()}
            >
              <h2 id="confirm-dialog-title">{confirmDialog.title}</h2>
              <p id="confirm-dialog-message">{confirmDialog.message}</p>
              <div className="confirm-dialog-actions">
                <button
                  type="button"
                  className="cancel-button"
                  data-dialog-initial-focus
                  onClick={closeConfirmDialog}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="danger-button"
                  disabled={isSaving}
                  onClick={() => {
                    confirmDialog.onConfirm?.();
                    closeConfirmDialog();
                  }}
                >
                  Confirm
                </button>
              </div>
            </section>
          </div>
        )}
        {isSearchOpen && (
          <GlobalSearch
            onClose={() => setIsSearchOpen(false)}
            onSelectResult={handleSelectSearchResult}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
          />
        )}
        {isRemindersOpen && (
          <RemindersModal
            reminders={reminders}
            timeZone={timezone}
            isSaving={isSaving}
            onClose={() => setIsRemindersOpen(false)}
            onUpdateReminderStatus={updateReminderStatus}
          />
        )}
        {summarizingNote && (
          <NoteSummarizerModal
            note={summarizingNote}
            projects={projects}
            isSaving={isSaving}
            onClose={() => setSummarizingNote(null)}
            onCreateNote={createNoteFromSummary}
            onCreateTasks={createTasksFromSummary}
            onShowToast={showToast}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
          />
        )}
        {isPlannerOpen && (
          <ProjectPlannerModal
            isSaving={isSaving}
            onClose={() => setIsPlannerOpen(false)}
            onPlanSaved={({ project, tasks: savedTasks }) => {
              setProjects((prev) => [...prev, project]);
              setTasks((prev) => [...prev, ...savedTasks]);
              if (!taskProject) setTaskProject(project.id);
            }}
            onShowToast={showToast}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
          />
        )}
      <aside className="sidebar" aria-label="Primary navigation" inert={confirmDialog.isOpen || isSearchOpen || isRemindersOpen}>
        <div className="sidebar-brand-row">
          <div className="brand-lockup">
            <div className="brand" aria-hidden="true">N</div>
            <span className="brand-wordmark">Nexora</span>
          </div>
          <button
            type="button"
            className="sidebar-collapse-toggle"
            aria-label={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-controls="primary-navigation"
            aria-expanded={!isSidebarCollapsed}
            title={isSidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setIsSidebarCollapsed((collapsed) => !collapsed)}
          >
            <span aria-hidden="true">{isSidebarCollapsed ? "›" : "‹"}</span>
          </button>
        </div>

        <button
          type="button"
          className="mobile-menu-toggle"
          aria-label={isMobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={isMobileNavOpen}
          aria-controls="primary-navigation"
          onClick={() => setIsMobileNavOpen((isOpen) => !isOpen)}
        >
          <span aria-hidden="true">{isMobileNavOpen ? "×" : "☰"}</span>
          <span>Menu</span>
        </button>

        <nav
          id="primary-navigation"
          className={`navigation ${isMobileNavOpen ? "mobile-open" : ""}`}
          aria-label="Main"
        >
          {menuItems.map((item) => (
            <button
              type="button"
              key={item.label}
              className={`nav-button ${activePage === item.label ? "active" : ""}`}
              aria-label={item.label}
              aria-current={activePage === item.label ? "page" : undefined}
              onClick={() => {
                setActivePage(item.label);
                setIsMobileNavOpen(false);
              }}
              title={item.label}
            >

                <NavigationIcon label={item.label} />
                <span className="nav-label">{item.label}</span>
              
            </button>
          ))}
        </nav>

        <button
  type="button"
  className={`settings-button ${activePage === "Settings" ? "active" : ""}`}
  title="Settings"
  aria-label="Settings"
  aria-current={activePage === "Settings" ? "page" : undefined}
  onClick={() => {
    setActivePage("Settings");
    setIsMobileNavOpen(false);
  }}
>
  <NavigationIcon label="Settings" />
</button>
      </aside>

      <main className="main-content" id="main-content" inert={confirmDialog.isOpen || isSearchOpen || isRemindersOpen}>
        <header className="page-header">
          <div>
            <h1>{activePage}</h1>
            <p>Your knowledge. Your life. In one place.</p>
          </div>
          
          <div className="header-actions">
            <button
              type="button"
              className={`reminders-trigger-button ${overdueRemindersCount > 0 ? "has-overdue" : ""}`}
              aria-label={`Open reminders (${activeRemindersCount} active)`}
              onClick={() => setIsRemindersOpen(true)}
            >
              <span>Reminders</span>
              {activeRemindersCount > 0 && (
                <span className="reminders-count-badge">{activeRemindersCount}</span>
              )}
            </button>
            <button
              type="button"
              className="global-search-trigger"
              aria-label={`Search workspace (${isMacPlatform ? "Cmd+K" : "Ctrl+K"})`}
              title={`Search workspace (${isMacPlatform ? "Cmd+K" : "Ctrl+K"})`}
              onClick={() => setIsSearchOpen(true)}
            >
              <svg
                className="global-search-trigger-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <span className="global-search-trigger-label">Search</span>
              <kbd className="global-search-shortcut" aria-hidden="true">
                {isMacPlatform ? "⌘K" : "Ctrl K"}
              </kbd>
            </button>
            <button
              type="button"
              className="profile"
              aria-label={`Open profile settings for ${displayName}`}
              title={`Profile settings: ${displayName}`}
              onClick={() => setActivePage("Settings")}
            >
              {displayName.charAt(0).toUpperCase()}
            </button>
            <button
              type="button"
              className="theme-toggle-button"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              onClick={() => {
                void changeTheme(theme === "dark" ? "light" : "dark");
              }}
              disabled={isSaving || isLoadingWorkspace}
            >
              <span aria-hidden="true">{theme === "dark" ? "☼" : "◐"}</span>
              <span className="theme-toggle-label">
                {theme === "dark" ? "Light mode" : "Dark mode"}
              </span>
            </button>
            <button
              type="button"
              className="logout-button"
              onClick={handleLogout}
              disabled={isLoggingOut}
            >
              {isLoggingOut ? "Logging out..." : "Log out"}
            </button>
          </div>
        </header>

        {isLoadingWorkspace && (
<p className="backend-status" role="status">Loading your saved workspace…</p>
        )}
        {isSaving && (
<p className="backend-status" role="status">Saving changes…</p>
        )}
        {workspaceError && (
<div className="backend-error" role="alert">
  <span>Backend unavailable: {workspaceError}</span>
  <button type="button" onClick={() => setWorkspaceRetry((retry) => retry + 1)}>
    Retry
  </button>
</div>
        )}

        {activePage === "Home" ? (
          <>
            <section className="stats-grid" aria-label="Workspace statistics">
              {stats.map((stat) => (
                <button
                  type="button"
                  className="stat-card"
                  key={stat.label}
                  onClick={() => setActivePage(stat.destination)}
                >
                  <span className="stat-icon" aria-hidden="true">
                    <NavigationIcon label={stat.icon} />
                  </span>
                  <span className="stat-content">
                    <span className="stat-label">{stat.label}</span>
                    <strong className="stat-value">{stat.value}</strong>
                    <small>{stat.detail}</small>
                  </span>
                  <span className="card-arrow" aria-hidden="true">›</span>
                </button>
              ))}
            </section>

            <section className="middle-grid">
              <section className="panel recent-panel">
                <div className="panel-heading">
                  <h2>Recent notes</h2>
                  <button type="button" onClick={() => setActivePage("Notes")}>View all</button>
                </div>

                <div className="note-list" role="list" aria-label="Recent notes">
                  {notes.length > 0 ? notes.slice(0, 5).map((note, index) => (
                    <div className="note-row" role="listitem" key={note.id || `${note.title}-${index}`}>
                      <span className={`note-dot ${note.color || "blue"}`} aria-hidden="true"></span>
                      <span className="note-title">{note.title}</span>
                      <span className="note-category">{note.category}</span>
                      <span className="note-date">{note.date}</span>
                    </div>
                  )) : (
                    <div className="dashboard-empty">
                      <p>No notes yet. Capture an idea to get started.</p>
                      <button type="button" onClick={() => setActivePage("Notes")}>Create a note</button>
                    </div>
                  )}
                </div>
              </section>

              <section className="panel dashboard-tasks">
                <div className="panel-heading">
                  <h2>Open tasks</h2>
                  <button type="button" onClick={() => setActivePage("Tasks")}>View all</button>
                </div>
                <div className="dashboard-task-list" role="list" aria-label="Open tasks">
                  {openTasks.length > 0 ? openTasks.slice(0, 5).map((task) => (
                    <label className="dashboard-task-row" role="listitem" key={task.id}>
                      <input
                        type="checkbox"
                        checked={task.completed}
                        onChange={() => toggleTask(task.id)}
                        aria-label={`Mark ${task.title} complete`}
                      />
                      <span className="dashboard-task-copy">
                        <strong>{task.title}</strong>
                        <small>{task.project || "No project"}</small>
                      </span>
                    </label>
                  )) : (
                    <div className="dashboard-empty">
                      <p>{tasks.length === 0 ? "No tasks yet. Add a task to plan your work." : "All tasks are complete."}</p>
                      {tasks.length === 0 && (
                        <button type="button" onClick={() => setActivePage("Tasks")}>View tasks</button>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </section>

            <section className="panel projects-overview">
              <div className="panel-heading">
                <h2>Projects</h2>
                <div className="projects-heading-actions">
                  <span>{areas.length} {areas.length === 1 ? "area" : "areas"}</span>
                  <button type="button" onClick={() => setActivePage("Projects")}>View all</button>
                </div>
              </div>
              {projects.length > 0 ? (
                <div className="project-overview-list" role="list" aria-label="Workspace projects">
                  {projects.slice(0, 4).map((project) => {
                    const projectTasks = tasks.filter((task) =>
                      task.projectId === project.id || task.project === project.name
                    );
                    const openProjectTasks = projectTasks.filter((task) => !task.completed).length;
                    const statusClass = String(project.status || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-");
                    const priorityClass = String(project.priority || "unknown").toLowerCase().replace(/[^a-z0-9]+/g, "-");

                    return (
                      <article className="project-overview-item" role="listitem" key={project.id}>
                        <div className="project-overview-copy">
                          <h3>{project.name}</h3>
                          <p>{openProjectTasks} open of {projectTasks.length} {projectTasks.length === 1 ? "task" : "tasks"}</p>
                        </div>
                        <div className="project-overview-badges">
                          <span className={`status-badge status-${statusClass}`}>{project.status || "Status not set"}</span>
                          <span className={`priority-badge priority-${priorityClass}`}>{project.priority || "Priority not set"}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="dashboard-empty">
                  <p>No projects yet. Create one to organize related tasks.</p>
                  <button type="button" onClick={() => setActivePage("Projects")}>Create a project</button>
                </div>
              )}
            </section>
          </>
        
) : activePage === "Projects" ? (
  <section className="panel page-panel">
    <div className="page-section-heading">
      <div>
        <h2>My Projects</h2>
        <p>Create and organize your projects.</p>
      </div>
      <div className="projects-heading-actions">
        <span className="count-label">{projects.length} {projects.length === 1 ? "Project" : "Projects"}</span>
        <button
          type="button"
          className="calendar-new-task-btn"
          disabled={isLoadingWorkspace || isSaving}
          onClick={() => setIsPlannerOpen(true)}
        >
          AI Project Planner
        </button>
      </div>
    </div>

    {projects.length === 0 && (
      <div className="project-empty-state">
        <h3>No projects yet</h3>
        <p>Create your first project to organize your work.</p>
        <button type="button" onClick={() => setIsProjectFormOpen(true)}>
          Create Project
        </button>
      </div>
    )}

    {(projects.length > 0 || isProjectFormOpen) && (
    <form className="workspace-form workspace-form-card" onSubmit={addProject} aria-label="Project form">
      <div className="workspace-form-heading">
        <h3>{editingProjectId !== null ? "Edit project" : "Add a project"}</h3>
      </div>
      <div className="workspace-field">
        <label htmlFor="project-name">Project name</label>
        <input
          id="project-name"
          type="text"
          value={projectName}
          aria-invalid={Boolean(formErrors["Project name"])}
          aria-describedby={formErrors["Project name"] ? "project-name-error" : undefined}
          onChange={(event) => {
            setProjectName(event.target.value);
            clearFormError("Project name");
          }}
          placeholder="Enter project name"
        />
        {formErrors["Project name"] && (
          <small id="project-name-error" className="form-error" role="alert">
            {formErrors["Project name"]}
          </small>
        )}
      </div>

      <div className="workspace-field">
        <label htmlFor="project-category">Category</label>
        <select
          id="project-category"
          value={projectCategory}
          onChange={(event) => setProjectCategory(event.target.value)}
        >
          <option>Work</option>
          <option>Learning</option>
          <option>Portfolio</option>
          <option>Personal</option>
        </select>
      </div>

      <div className="workspace-field">
        <label htmlFor="project-priority">Priority</label>
        <select
          id="project-priority"
          value={projectPriority}
          onChange={(event) => setProjectPriority(event.target.value)}
        >
          <option>Low</option>
          <option>Medium</option>
          <option>High</option>
        </select>
      </div>

      <div className="workspace-form-actions">
        <button type="submit" disabled={isSaving || isLoadingWorkspace}>
          {editingProjectId !== null ? "Update Project" : "+ Add Project"}
        </button>
        {editingProjectId !== null && (
          <button type="button" className="secondary-action" onClick={resetProjectForm}>
            Cancel
          </button>
        )}
      </div>
    </form>
    )}

    {projects.length > 0 && (
    <div className="workspace-list" role="list" aria-label="Projects">
      {projects.map((project) => (
        <div className="workspace-item workspace-item-with-attachments" role="listitem" key={project.id}>
          <div className="workspace-item-main-row">
            <div>
              <h3>{project.name}</h3>
              <small>
                {project.category} · {project.priority} Priority
              </small>
            </div>

            <span className="status-label">{project.status}</span>

            <div className="action-buttons">
              <button
                type="button"
                aria-label={`Edit project ${project.name}`}
                onClick={() => startEditProject(project)}
              >
                Edit
              </button>

              <button
                type="button"
                aria-label={`Delete project ${project.name}`}
                onClick={() => deleteProject(project.id)}
              >
                Delete
              </button>
            </div>
          </div>

          <AttachmentSection
            entityType="project"
            entityId={project.id}
            attachments={attachments}
            disabled={isSaving || isLoadingWorkspace}
            onUploaded={handleAttachmentUploaded}
            onDeleted={handleAttachmentDeleted}
            onShowToast={showToast}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
          />
        </div>
      ))}
    </div>
    )}
  </section>

                 
        ) : activePage === "Tasks" ? (
          <section className="panel page-panel">
            <div className="page-section-heading">
              <div>
                <h2>My Tasks</h2>
                <p>Manage your tasks and track your progress.</p>
              </div>
              {tasks.length > 0 && (
                <span className="count-label">
                  {tasks.filter((task) => task.completed).length} / {tasks.length} complete
                </span>
              )}
            </div>

            {tasks.length === 0 && (
              <div className="task-empty-state">
                <h3>No tasks yet</h3>
                <p>Add your first task and start tracking your progress.</p>
                <button type="button" onClick={() => setIsTaskFormOpen(true)}>
                  Add Task
                </button>
              </div>
            )}

            {(tasks.length > 0 || isTaskFormOpen) && (
            <form className="workspace-form workspace-form-card" onSubmit={addTask} aria-label="Task form">
              <div className="workspace-form-heading">
                <h3>Add a task</h3>
              </div>
              <div className="workspace-field">
                <label htmlFor="task-title">Task title</label>
                <input
                  id="task-title"
                  type="text"
                  value={taskTitle}
                  aria-invalid={Boolean(formErrors["Task title"])}
                  aria-describedby={formErrors["Task title"] ? "task-title-error" : undefined}
                  onChange={(event) => {
                    setTaskTitle(event.target.value);
                    clearFormError("Task title");
                  }}
                  placeholder="Enter task name"
                />
                {formErrors["Task title"] && (
                  <small id="task-title-error" className="form-error" role="alert">
                    {formErrors["Task title"]}
                  </small>
                )}
              </div>

              <div className="workspace-field">
                <label htmlFor="task-project">Project</label>
                <select
                  id="task-project"
                  value={taskProject}
                  aria-invalid={Boolean(formErrors["Task project"])}
                  aria-describedby={formErrors["Task project"] ? "task-project-error" : undefined}
                  onChange={(event) => {
                    setTaskProject(event.target.value);
                    clearFormError("Task project");
                  }}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                {formErrors["Task project"] && (
                  <small id="task-project-error" className="form-error" role="alert">
                    {formErrors["Task project"]}
                  </small>
                )}
              </div>

              <div className="workspace-field">
                <label htmlFor="task-due-date">Due date (optional)</label>
                <input
                  id="task-due-date"
                  type="date"
                  value={taskDueDate}
                  onChange={(event) => {
                    setTaskDueDate(event.target.value);
                    clearFormError("Task reminder");
                    clearFormError("Task recurrence");
                  }}
                />
              </div>

              <div className="workspace-field">
                <label htmlFor="task-reminder">Reminder</label>
                <select
                  id="task-reminder"
                  value={taskReminderOffset}
                  onChange={(event) => {
                    setTaskReminderOffset(event.target.value);
                    clearFormError("Task reminder");
                  }}
                >
                  {REMINDER_OFFSET_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {formErrors["Task reminder"] && (
                  <small className="form-error" role="alert">
                    {formErrors["Task reminder"]}
                  </small>
                )}
              </div>

              <div className="workspace-field">
                <label htmlFor="task-recurrence">Repeat</label>
                <select
                  id="task-recurrence"
                  value={taskRecurrenceFreq}
                  onChange={(event) => {
                    setTaskRecurrenceFreq(event.target.value);
                    clearFormError("Task recurrence");
                  }}
                >
                  <option value="">Does not repeat</option>
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
                {formErrors["Task recurrence"] && (
                  <small className="form-error" role="alert">
                    {formErrors["Task recurrence"]}
                  </small>
                )}
              </div>

              {taskRecurrenceFreq && (
                <>
                  <div className="workspace-field">
                    <label htmlFor="task-recurrence-interval">Every (interval)</label>
                    <input
                      id="task-recurrence-interval"
                      type="number"
                      min="1"
                      max="365"
                      value={taskRecurrenceInterval}
                      onChange={(event) => setTaskRecurrenceInterval(event.target.value)}
                    />
                  </div>
                  <div className="workspace-field">
                    <label htmlFor="task-recurrence-end">End date (optional)</label>
                    <input
                      id="task-recurrence-end"
                      type="date"
                      value={taskRecurrenceEndDate}
                      onChange={(event) => {
                        setTaskRecurrenceEndDate(event.target.value);
                        clearFormError("Task recurrence");
                      }}
                    />
                  </div>
                </>
              )}

              <div className="workspace-form-actions">
                <button type="submit" disabled={isSaving || isLoadingWorkspace}>+ Add Task</button>
              </div>
            </form>
            )}

            {tasks.length > 0 && (
            <div className="workspace-list task-list" role="list" aria-label="Tasks">
              {tasks.map((task) => {
                const deadlineStatus = getTaskDeadlineStatus(task, toIsoDate(new Date()));
                return (
                <div className={`workspace-item workspace-item-with-attachments ${task.isSkipped ? "task-skipped" : ""}`} role="listitem" key={task.id}>
                  <div className="workspace-item-main-row">
                    <label className="task-label">
                      <input
                        type="checkbox"
                        checked={task.completed}
                        disabled={isSaving || isLoadingWorkspace || task.isSkipped}
                        onChange={() => toggleTask(task.id)}
                      />
                      <span className={task.completed || task.isSkipped ? "completed-task" : ""}>
                        {task.title}
                      </span>
                    </label>
                    <div className="task-item-meta">
                      {task.recurrence && (
                        <span className="task-recurrence-badge">
                          {task.recurrence.frequency} ({task.recurrence.status})
                        </span>
                      )}
                      {task.reminder && (
                        <span className="task-reminder-badge">
                          Reminder: {task.reminder.status}
                        </span>
                      )}
                      {task.dueDate && (
                        <span className={`calendar-status-badge status-${deadlineStatus}`}>
                          {formatShortDate(task.dueDate)}
                        </span>
                      )}
                      <small>{task.project}</small>
                      {task.recurrenceId && (
                        <button
                          type="button"
                          className="secondary-action task-inline-btn"
                          disabled={isSaving}
                          onClick={() => void toggleSkipTask(task)}
                        >
                          {task.isSkipped ? "Unskip" : "Skip"}
                        </button>
                      )}
                      {task.recurrence && task.recurrence.status === "active" && (
                        <button
                          type="button"
                          className="secondary-action task-inline-btn"
                          disabled={isSaving}
                          onClick={() => void updateRecurrenceStatus(task.recurrence.id, "paused")}
                        >
                          Pause
                        </button>
                      )}
                      {task.recurrence && task.recurrence.status === "paused" && (
                        <button
                          type="button"
                          className="secondary-action task-inline-btn"
                          disabled={isSaving}
                          onClick={() => void updateRecurrenceStatus(task.recurrence.id, "active")}
                        >
                          Resume
                        </button>
                      )}
                      {task.recurrence && task.recurrence.status !== "stopped" && (
                        <button
                          type="button"
                          className="secondary-action task-inline-btn"
                          disabled={isSaving}
                          onClick={() => void updateRecurrenceStatus(task.recurrence.id, "stopped")}
                        >
                          Stop
                        </button>
                      )}
                      <button
                        type="button"
                        className="secondary-action task-inline-btn"
                        aria-label={`Delete task ${task.title}`}
                        disabled={isSaving}
                        onClick={() => deleteTask(task.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <AttachmentSection
                    entityType="task"
                    entityId={task.id}
                    attachments={attachments}
                    disabled={isSaving || isLoadingWorkspace}
                    onUploaded={handleAttachmentUploaded}
                    onDeleted={handleAttachmentDeleted}
                    onShowToast={showToast}
                    onSessionExpired={() => {
                      resetSessionState();
                      showToast("Your session expired. Please log in again.", "error");
                    }}
                  />
                </div>
                );
              })}
            </div>
            )}

            {tasks.length > 0 && (
            <p className="task-summary">
              Completed: {tasks.filter((task) => task.completed).length} / {tasks.length}
            </p>
            )}
          </section>
        ) : activePage === "Calendar" ? (
          <CalendarPage
            tasks={tasks}
            projects={projects}
            isLoadingWorkspace={isLoadingWorkspace}
            workspaceError={workspaceError}
            isSaving={isSaving}
            onRetryWorkspace={() => setWorkspaceRetry((retry) => retry + 1)}
            onCreateTask={createTaskFromCalendar}
            onUpdateTask={updateTaskFromCalendar}
            onToggleTask={toggleTask}
            onGoToProjects={() => setActivePage("Projects")}
          />
        ) : activePage === "Kanban" ? (
          <KanbanPage
            tasks={tasks}
            projects={projects}
            isLoadingWorkspace={isLoadingWorkspace}
            workspaceError={workspaceError}
            isSaving={isSaving}
            onRetryWorkspace={() => setWorkspaceRetry((retry) => retry + 1)}
            onCreateTask={createTaskFromCalendar}
            onUpdateTask={updateTaskFromCalendar}
            onGoToProjects={() => setActivePage("Projects")}
          />
        ) : activePage === "Analytics" ? (
          <AnalyticsPage
            tasksCount={tasks.length}
            projectsCount={projects.length}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
            onGoToTasks={() => setActivePage("Tasks")}
          />
        ) : activePage === "Recycle Bin" ? (
          <RecycleBinPage
            timeZone={timezone}
            isSaving={isSaving}
            onRestoreComplete={refreshWorkspaceCollections}
            onOpenConfirm={openConfirmDialog}
            onShowToast={showToast}
            onSessionExpired={() => {
              resetSessionState();
              showToast("Your session expired. Please log in again.", "error");
            }}
          />
        ) : activePage === "Notes" ? (
          <section className="panel page-panel notes-page-panel">
            <div className="page-section-heading">
              <div>
                <h2>Notes</h2>
                <p>Your saved knowledge and ideas.</p>
              </div>
              {notes.length > 0 && (
                <span className="count-label">{notes.length} {notes.length === 1 ? "Note" : "Notes"}</span>
              )}
            </div>

            {notes.length === 0 ? (
              <div className="notes-empty-state">
                <h3>No notes yet</h3>
                <p>Capture your thoughts and ideas to get started.</p>
                <button type="button" onClick={openNoteCapture}>
                  Create Note
                </button>
              </div>
            ) : (
              <div className="workspace-list notes-list" role="list" aria-label="Saved notes">
                
{notes.map((note, index) => (
  <div
    className="note-row note-row-with-attachments"
    role="listitem"
    key={note.id ?? `${note.title}-${index}`}
  >
    <div className="note-row-top">
      <span className={`note-dot ${note.color}`}></span>

      <div className="note-main">
        {editingNoteId === note.id ? (
          <div className="note-edit-fields">
            <input
              type="text"
              value={noteEditValue}
              onChange={(event) => setNoteEditValue(event.target.value)}
              aria-label="Edit note title"
            />
            <textarea
              rows={3}
              value={noteEditContent}
              onChange={(event) => setNoteEditContent(event.target.value)}
              placeholder="Write note content..."
              aria-label="Edit note content"
            />
          </div>
        ) : (
          <span className="note-title">{note.title}</span>
        )}
        <div className="note-meta">
          <span className="note-category">{note.category}</span>
          <span className="note-date">{note.date}</span>
        </div>
      </div>

      <div className="note-actions">
        {editingNoteId === note.id ? (
          <>
            <button type="button" onClick={saveNoteEdit} disabled={isSaving}>Save</button>
            <button type="button" onClick={cancelEditNote} disabled={isSaving}>Cancel</button>
          </>
        ) : (
          <>
          {note.id && (
            <button
              type="button"
              onClick={() => setSummarizingNote(note)}
              disabled={isSaving}
            >
              Summarize
            </button>
          )}
          <button
            type="button"
            onClick={() => startEditNote(note)}
            disabled={isSaving}
          >
            Edit
          </button>

          <button
            type="button"
            onClick={() => deleteNote(note.id)}
            disabled={isSaving}
          >
            Delete
          </button>
          </>
        )}
      </div>
    </div>

    {note.id && (
      <AttachmentSection
        entityType="note"
        entityId={note.id}
        attachments={attachments}
        disabled={isSaving || isLoadingWorkspace}
        onUploaded={handleAttachmentUploaded}
        onDeleted={handleAttachmentDeleted}
        onShowToast={showToast}
        onSessionExpired={() => {
          resetSessionState();
          showToast("Your session expired. Please log in again.", "error");
        }}
      />
    )}
  </div>
))}

              </div>
            )}
          </section>
       ) : activePage === "Areas" ? (
    <section className="panel page-panel">
        <div className="page-section-heading">
          <div>
            <h2>My Areas</h2>
            <p>Organize your ongoing responsibilities and life categories.</p>
          </div>
          <span className="count-label">{areas.length} {areas.length === 1 ? "Area" : "Areas"}</span>
        </div>

        {/* Add Area Form */}
        <form className="workspace-form workspace-form-card" onSubmit={addArea} aria-label="Area form">
          <div className="workspace-form-heading">
            <h3>{isEditingArea ? "Edit area" : "Add an area"}</h3>
          </div>
          <div className="workspace-field">
            <label htmlFor="area-name">Area name</label>
            <input
              id="area-name"
              type="text"
              value={areaName}
              aria-invalid={Boolean(formErrors["Area name"])}
              aria-describedby={formErrors["Area name"] ? "area-name-error" : undefined}
              onChange={(event) => {
                setAreaName(event.target.value);
                clearFormError("Area name");
              }}
              placeholder="Enter area name"
            />
            {formErrors["Area name"] && (
              <small id="area-name-error" className="form-error" role="alert">
                {formErrors["Area name"]}
              </small>
            )}
          </div>

          <div className="workspace-field">
            <label htmlFor="area-description">Description</label>
            <input
              id="area-description"
              type="text"
              value={areaDescription}
              onChange={(event) => setAreaDescription(event.target.value)}
              placeholder="Enter description"
            />
          </div>

          <div className="workspace-field">
            <label htmlFor="area-category">Category</label>
            <select
              id="area-category"
              value={areaCategory}
              onChange={(event) => setAreaCategory(event.target.value)}
            >
              <option>Professional</option>
              <option>Personal</option>
              <option>Learning</option>
              <option>Finance</option>
            </select>
          </div>

          <div className="workspace-form-actions">
            <button type="submit" disabled={isSaving || isLoadingWorkspace}>
              {isEditingArea ? "Update Area" : "+ Add Area"}
            </button>
            {isEditingArea && (
              <button
                type="button"
                className="secondary-action"
                onClick={() => {
                  setAreaName("");
                  setAreaDescription("");
                  setAreaCategory("Professional");
                  setEditingAreaId(null);
                  setIsEditingArea(false);
                }}
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        {/* Areas List */}
        <div className="workspace-list" role="list" aria-label="Areas">
          {areas.map((area) => (
    <div className="workspace-item" role="listitem" key={area.id}>
        <div>
            <h3>{area.name}</h3>
            <small>{area.description}</small>
        </div>

        <span className="status-label">
            {area.category}
        </span>

        <div className="action-buttons">
           <button
    type="button"
    aria-label={`Edit area ${area.name}`}
    onClick={() => startEditArea(area)}
>
    Edit
</button>

            <button
                type="button"
                aria-label={`Delete area ${area.name}`}
                onClick={() => deleteArea(area.id)}
            >
                Delete
            </button>
        </div>
    </div>
))}
        </div>

        {areas.length === 0 && (
            <div className="area-empty-state">
              <h3>No areas yet</h3>
              <p>Add a life or work area to organize related projects and tasks.</p>
            </div>
        )}
    </section>

) : activePage === "Resources" ? (
    <section className="panel page-panel">
        <div className="panel-heading">
            <div>
                <h2>My Resources</h2>
                <p>Save and organize useful learning materials.</p>
            </div>

            <span className="status-label">
                {resources.length} Resources
            </span>
        </div>

        {/* Add / Edit Resource Form */}
        <form className="workspace-form workspace-form-card" onSubmit={saveResource} aria-label="Resource form" noValidate>
            <div className="workspace-form-heading">
              <h3>{editingResourceId !== null ? "Edit resource" : "Add a resource"}</h3>
            </div>
            <div className="workspace-field">
              <label htmlFor="resource-title">Resource title</label>
              <input
                id="resource-title"
                type="text"
                placeholder="Resource title"
                value={resourceTitle}
                aria-invalid={Boolean(formErrors["Resource title"])}
                aria-describedby={formErrors["Resource title"] ? "resource-title-error" : undefined}
                onChange={(event) =>{
                  setResourceTitle(event.target.value);
                  clearFormError("Resource title");
                }}
              />
              {formErrors["Resource title"] && (
                <small id="resource-title-error" className="form-error" role="alert">
                  {formErrors["Resource title"]}
                </small>
              )}
            </div>

            <div className="workspace-field">
              <label htmlFor="resource-url">Resource URL</label>
              <input
                id="resource-url"
                type="url"
                placeholder="Resource URL (https://...)"
                value={resourceUrl}
                aria-invalid={Boolean(formErrors["Resource URL"])}
                aria-describedby={formErrors["Resource URL"] ? "resource-url-error" : undefined}
                onChange={(event) => {
                  setResourceUrl(event.target.value);
                  clearFormError("Resource URL");
                }}
              />
              {formErrors["Resource URL"] && (
                <small id="resource-url-error" className="form-error" role="alert">
                  {formErrors["Resource URL"]}
                </small>
              )}
            </div>

            <div className="workspace-field">
              <label htmlFor="resource-category">Category</label>
              <select
                id="resource-category"
                value={resourceCategory}
                onChange={(event) => setResourceCategory(event.target.value)}
              >
                <option value="Learning">Learning</option>
                <option value="Documentation">Documentation</option>
                <option value="SAP Fiori">SAP Fiori</option>
                <option value="Development">Development</option>
                <option value="Tools">Tools</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div className="workspace-form-actions">
              <button type="submit" disabled={isSaving || isLoadingWorkspace}>
                {editingResourceId !== null ? "Update Resource" : "+ Add Resource"}
              </button>
              {editingResourceId !== null && (
                <button type="button" className="secondary-action" onClick={resetResourceForm}>
                  Cancel
                </button>
              )}
            </div>
        </form>

        {/* Search and Filter */}
        <div className="resource-filters">
            <div className="resource-filter-field">
              <label htmlFor="resource-search">Search resources</label>
              <input
                  id="resource-search"
                  type="search"
                  placeholder="Search resources..."
                  value={searchResource}
                  onChange={(event) => setSearchResource(event.target.value)}
              />
            </div>

            <div className="resource-filter-field">
              <label htmlFor="resource-filter-category">Category</label>
              <select
                  id="resource-filter-category"
                  value={filterResourceCategory}
                  onChange={(event) => setFilterResourceCategory(event.target.value)}
              >
                  <option value="All">All Categories</option>
                  <option value="Learning">Learning</option>
                  <option value="Documentation">Documentation</option>
                  <option value="SAP Fiori">SAP Fiori</option>
                  <option value="Development">Development</option>
                  <option value="Tools">Tools</option>
                  <option value="Other">Other</option>
              </select>
            </div>
        </div>

        {/* Resources Cards */}
        <div className="resource-grid" role="list" aria-label="Resources">
            {filteredResources.map((resource) => (
                <div className="resource-card" role="listitem" key={resource.id}>
                    <span className="status-label">
                        {resource.category}
                    </span>

                    <h3>{resource.title}</h3>

                    <a
                        href={resource.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${resource.title} in a new tab`}
                    >
                        Open Resource ↗
                    </a>

                    <div className="action-buttons">
                        <button
                            type="button"
                            aria-label={`Edit resource ${resource.title}`}
                            onClick={() => startEditResource(resource)}
                        >
                            Edit
                        </button>

                        <button
                            type="button"
                            aria-label={`Delete resource ${resource.title}`}
                            onClick={() => deleteResource(resource.id)}
                        >
                            Delete
                        </button>
                    </div>
                </div>
            ))}
        </div>

        {filteredResources.length === 0 && (
            <p className="empty-message">
                No resources found. Try another search or add a resource.
            </p>
        )}
    </section>
) : activePage === "Settings" ? (
  <section className="panel page-panel settings-page">
    <div className="settings-page-heading">
      <h2>Settings</h2>
      <p>Manage your Nexora preferences and workspace.</p>
    </div>

    {/* 1. Profile Settings */}
    <div className="settings-card">
      <div className="settings-card-heading">
        <h3>Profile Settings</h3>
        <p>Update your display name.</p>
      </div>

      <form className="workspace-form" onSubmit={saveProfile} aria-label="Profile form">
        <div className="workspace-field profile-field">
          <label htmlFor="profile-name">Profile name</label>
          <input
            id="profile-name"
            type="text"
            value={profileInput}
            aria-invalid={Boolean(formErrors["Profile name"])}
            aria-describedby={formErrors["Profile name"] ? "profile-name-error" : undefined}
            onChange={(event) => {
              setProfileInput(event.target.value);
              clearFormError("Profile name");
            }}
            placeholder="Enter your name"
          />
          {formErrors["Profile name"] && (
            <small id="profile-name-error" className="form-error" role="alert">
              {formErrors["Profile name"]}
            </small>
          )}
        </div>
        <div className="workspace-form-actions">
          <button type="submit" disabled={isSaving || isLoadingWorkspace}>Save Profile</button>
        </div>
      </form>

      <small>Current profile: {displayName}</small>
    </div>

    {/* 2. Appearance */}
    <div className="settings-card">
      <h3>Appearance</h3>
      <p>Choose your preferred application theme.</p>

      <div className="settings-actions">
        <button
          type="button"
          className={theme === "dark" ? "selected-theme" : ""}
          onClick={() => changeTheme("dark")}
        >
          Dark Mode
        </button>

        <button
          type="button"
          className={theme === "light" ? "selected-theme" : ""}
          onClick={() => changeTheme("light")}
        >
          Light Mode
        </button>
      </div>

      <small>Current theme: {theme}</small>

      <div className="workspace-field settings-timezone-field">
        <label htmlFor="settings-timezone">Timezone (for reminders &amp; recurring dates)</label>
        <select
          id="settings-timezone"
          value={timezone}
          disabled={isSaving || isLoadingWorkspace}
          onChange={(event) => void changeTimezone(event.target.value)}
        >
          {[
            "UTC",
            "America/New_York",
            "America/Chicago",
            "America/Denver",
            "America/Los_Angeles",
            "Europe/London",
            "Europe/Berlin",
            "Asia/Kolkata",
            "Asia/Tokyo",
            "Australia/Sydney",
          ].map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
      </div>
    </div>

    {/* 3. Data Management */}
    <div className="settings-card">
      <h3>Data Management</h3>
      <p>Back up or reset your workspace data.</p>

      <div className="settings-actions">
        <button type="button" onClick={exportWorkspace}>
          Export Workspace
        </button>

        <button
          type="button"
          className="danger-button"
          onClick={resetWorkspace}
        >
          Reset Workspace
        </button>
      </div>
    </div>

    {/* 4. Account */}
    <div className="settings-card">
      <h3>Account</h3>
      <p>
        Signed in as <strong>{authenticatedUser.displayName}</strong> ({authenticatedUser.email}).
      </p>

      <div className="settings-actions">
        <button
          type="button"
          className="danger-button"
          onClick={handleLogout}
          disabled={isLoggingOut}
        >
          {isLoggingOut ? "Logging out..." : "Log Out"}
        </button>
      </div>
    </div>

    {/* 5. About */}
    <div className="settings-card">
      <h3>About Nexora</h3>

      <div className="about-details">
        <p><strong>Application:</strong> Nexora</p>
        <p><strong>Version:</strong> 1.0.0</p>
        <p><strong>Description:</strong> Personal knowledge and productivity workspace.</p>
        <p><strong>AI Assistant:</strong> QAssist powered by Google Gemini</p>
      </div>
    </div>

  </section>
) : (
  <section className="panel page-panel">
    <h2>{activePage}</h2>
    <p>This section is ready for the next development step.</p>
  </section>
)}
      </main>

      <aside className="right-panel" aria-label="Assistant and capture tools" inert={confirmDialog.isOpen || isSearchOpen || isRemindersOpen}>
        <QAssistPanel
          conversations={conversations}
          activeConversationId={activeConversationId}
          messages={messages}
          chatInput={chatInput}
          onChatInputChange={setChatInput}
          onSendMessage={sendMessage}
          onNewChat={() => {
            setActiveConversationId(null);
            setMessages([]);
            setChatError("");
            setFailedChatPrompt("");
          }}
          onClearConversations={clearAllConversations}
          onSelectConversation={selectConversation}
          onRenameConversation={renameConversation}
          onDeleteConversation={deleteConversation}
          onNavigateToReference={(ref) => {
            if (ref?.page) setActivePage(ref.page);
          }}
          hasWorkspaceData={
            projects.length + tasks.length + notes.length + areas.length + resources.length > 0
          }
          isLoading={isLoading}
          isLoadingConversation={isLoadingConversation}
          isLoadingWorkspace={isLoadingWorkspace}
          isSaving={isSaving}
          workspaceError={workspaceError}
          chatError={chatError}
          failedPrompt={failedChatPrompt}
          onRetry={() => sendMessage(failedChatPrompt)}
          onDismissError={() => {
            setChatError("");
            setFailedChatPrompt("");
          }}
        />

        <section className="capture-section" aria-labelledby="capture-heading">
          <h3 id="capture-heading">Capture</h3>
          <div className="capture-tabs" role="group" aria-label="Capture type">
            {["Web", "Note", "File"].map((type) => (
              <button
                type="button"
                key={type}
                className={captureType === type ? "selected" : ""}
                aria-pressed={captureType === type}
                onClick={() => setCaptureType(type)}
              >
                <span aria-hidden="true">
                  {type === "Web" ? "✣" : type === "Note" ? "▤" : "▱"}
                </span>{" "}
                {type}
              </button>
            ))}
          </div>

          <div className="capture-input">
           <label className="sr-only" htmlFor="capture-input">
             {captureType === "Note" ? "Note title" : captureType === "Web" ? "Web resource or title" : "File name"}
           </label>
           <input
  id="capture-input"
  ref={captureInputRef}
  value={captureValue}
  aria-invalid={Boolean(formErrors["Capture input"])}
  aria-describedby={formErrors["Capture input"] ? "capture-input-error" : undefined}
  onChange={(event) => {
    setCaptureValue(event.target.value);
    clearFormError("Capture input");
  }}
  placeholder={
    captureType === "Web"
      ? "Paste a web link or resource title"
      : captureType === "Note"
      ? "Write a note title"
      : "Enter a file name"
  }
/>

{formErrors["Capture input"] && (
  <small id="capture-input-error" className="form-error" role="alert">
    {formErrors["Capture input"]}
  </small>
)}
            <button type="button" onClick={saveCapture} disabled={isSaving || isLoadingWorkspace}>Save</button>
          </div>
          <p className="capture-hint">✧ Turn anything into knowledge.</p>
        </section>
      </aside>
    </div>
  );
}

export default App;
