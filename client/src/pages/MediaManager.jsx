import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  FolderOpen, Folder, FolderPlus, FolderInput, UploadCloud, Search, LayoutGrid, List,
  Film, Music2, Image as ImageIcon, Play, Square, Scissors, Waves, Clock, HardDrive,
  Trash2, Pencil, Download, Plus, X, Check, Save, ListMusic, SkipBack, SkipForward,
  Loader2, CircleDot, Eye, Tag, Info, Layers, AudioLines, MonitorPlay, Zap, PackageOpen,
  RefreshCw, AlertTriangle, Disc3, Clapperboard,
} from 'lucide-react';
import { productionSocket } from '../socket';
import { PageHeader, StatusBadge, EmptyState } from '../components/ui/kit';
import { Reveal, Segmented } from '../components/ui/motion';
import Modal from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

/* ---------------------------------------------------------------------------
   MEDIA LIBRARY — server-backed ingest, organisation and live playout
   Real uploads and demo assets share one library, one rundown queue and a
   single live program playout strip wired to `/output/pgm`.
   --------------------------------------------------------------------------- */

const API = '/api/media';

const TYPE_META = {
  video: { label: 'Video', Icon: Film, color: '#a2d0ff', mid: '#6ea8ff', soft: 'rgba(108, 184, 255, 0.12)' },
  image: { label: 'Image', Icon: ImageIcon, color: '#c9b8ff', mid: '#9f8bf5', soft: 'rgba(167, 139, 250, 0.12)' },
  audio: { label: 'Audio', Icon: Music2, color: '#ffca7d', mid: '#f2a94b', soft: 'rgba(255, 180, 84, 0.12)' },
};
const FALLBACK_META = { label: 'File', Icon: PackageOpen, color: '#a8adb6', mid: '#737882', soft: 'rgba(255, 255, 255, 0.06)' };
const metaFor = (type) => TYPE_META[type] || FALLBACK_META;

const DURATIONS = [
  { label: '0.3s', ms: 300 },
  { label: '0.6s', ms: 600 },
  { label: '1.0s', ms: 1000 },
  { label: '1.5s', ms: 1500 },
];

const TYPE_FILTERS = [
  { value: 'all', label: 'All types', Icon: Layers },
  { value: 'video', label: 'Video', Icon: Film },
  { value: 'audio', label: 'Audio', Icon: Music2 },
  { value: 'image', label: 'Images', Icon: ImageIcon },
];

const VIEW_OPTIONS = [
  { value: 'grid', label: 'Grid', icon: LayoutGrid },
  { value: 'list', label: 'List', icon: List },
];

const formatBytes = (bytes) => {
  const n = Number(bytes) || 0;
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${parseFloat((n / Math.pow(1024, i)).toFixed(1))} ${units[i]}`;
};

const formatDuration = (sec) => {
  const total = Number(sec) || 0;
  if (total <= 0) return '—';
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

const formatDate = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const previewUrlFor = (file) => {
  if (!file) return null;
  if (file.hasFile && file.url) return file.url;
  // Demo images resolve to generated broadcast SVG artwork on the server.
  if (file.type === 'image') return `${API}/file/${file.id}`;
  return null;
};

const parseJson = async (res) => {
  try { return await res.json(); } catch (_) { return {}; }
};

export default function MediaManager() {
  const toast = useToast();

  // ── Library data ──
  const [files, setFiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [folderCounts, setFolderCounts] = useState({});
  const [stats, setStats] = useState(null);
  const [savedPlaylists, setSavedPlaylists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // ── Filters & view ──
  const [folder, setFolder] = useState('All');
  const [typeFilter, setTypeFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [viewMode, setViewMode] = useState('grid');
  const [selected, setSelected] = useState(null);

  // ── Upload state ──
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);

  // ── Playout / transition state ──
  const [transitionMode, setTransitionMode] = useState('fade');
  const [transitionDuration, setTransitionDuration] = useState(600);
  const [pgmMedia, setPgmMedia] = useState(null);
  const [playoutBusy, setPlayoutBusy] = useState(false);

  // ── Queue state ──
  const [playlist, setPlaylist] = useState([]);
  const [playingIdx, setPlayingIdx] = useState(-1);
  const [showSavePlaylist, setShowSavePlaylist] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [savingPlaylist, setSavingPlaylist] = useState(false);

  // ── Detail editing ──
  const [newTag, setNewTag] = useState('');
  const [previewError, setPreviewError] = useState(false);

  // ── Modals ──
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [moveTarget, setMoveTarget] = useState(null);
  const [moveDest, setMoveDest] = useState('');
  const [moving, setMoving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fileInputRef = useRef(null);
  const fetchSeqRef = useRef(0);
  const dragDepthRef = useRef(0);

  // Debounce free-text search so keystrokes do not each hit the API.
  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchTerm.trim()), 220);
    return () => window.clearTimeout(t);
  }, [searchTerm]);

  const pgmMediaId = pgmMedia?.id || null;
  const selectedFile = useMemo(() => files.find((f) => f.id === selected) || null, [files, selected]);
  const previewSrc = previewUrlFor(selectedFile);
  const pgmFile = files.find((f) => f.id === pgmMediaId) || null;
  const pgmName = pgmFile?.name || pgmMedia?.name || 'Media playout';

  // ─────────────────────────────────────────────────────────────
  //  Server sync
  // ─────────────────────────────────────────────────────────────
  const fetchFiles = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const params = new URLSearchParams();
      if (folder !== 'All') params.set('folder', folder);
      if (typeFilter !== 'all') params.set('type', typeFilter);
      if (searchQuery) params.set('search', searchQuery);
      if (sortBy) params.set('sort', sortBy);
      const res = await fetch(`${API}?${params.toString()}`);
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'Could not load the media library.');
      if (seq !== fetchSeqRef.current) return;
      setFiles(data.files || []);
      if (Array.isArray(data.folders)) setFolders(data.folders);
    } catch (err) {
      if (seq === fetchSeqRef.current) {
        toast.error(err.message || 'Could not load the media library.', { title: 'Library unavailable' });
      }
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, [folder, typeFilter, searchQuery, sortBy, toast]);

  const fetchFolders = useCallback(async () => {
    try {
      const res = await fetch(`${API}/folders`);
      const data = await parseJson(res);
      if (!res.ok) return;
      const counts = {};
      (data.folders || []).forEach((f) => { counts[f.name] = f.count; });
      setFolderCounts(counts);
      setFolders((data.folders || []).map((f) => f.name));
    } catch (_) {}
  }, []);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`${API}/stats`);
      const data = await parseJson(res);
      if (res.ok) setStats(data);
    } catch (_) {}
  }, []);

  const fetchPlaylists = useCallback(async () => {
    try {
      const res = await fetch(`${API}/playlists`);
      const data = await parseJson(res);
      if (res.ok) setSavedPlaylists(data.playlists || []);
    } catch (_) {}
  }, []);

  const fetchCurrentPlayout = useCallback(async () => {
    try {
      const res = await fetch(`${API}/playout/current`);
      const data = await parseJson(res);
      if (res.ok && data.media) {
        setPgmMedia({ id: data.media.id, name: data.media.name, type: data.media.type });
      }
    } catch (_) {}
  }, []);

  useEffect(() => { fetchFiles(); }, [fetchFiles]);
  useEffect(() => {
    fetchFolders();
    fetchStats();
    fetchPlaylists();
    fetchCurrentPlayout();
  }, [fetchFolders, fetchStats, fetchPlaylists, fetchCurrentPlayout]);

  // Live playout socket state
  useEffect(() => {
    productionSocket.connect();
    const onPlay = (file) => {
      if (!file?.id) return;
      setPgmMedia({ id: file.id, name: file.name, type: file.type });
    };
    const onStop = () => setPgmMedia(null);
    productionSocket.on('media:play', onPlay);
    productionSocket.on('media:stop', onStop);
    return () => {
      productionSocket.off('media:play', onPlay);
      productionSocket.off('media:stop', onStop);
    };
  }, []);

  useEffect(() => {
    setPreviewError(false);
    setNewTag('');
  }, [selectedFile?.id, previewSrc]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([fetchFiles(), fetchFolders(), fetchStats()]);
    } finally {
      setRefreshing(false);
    }
  }, [fetchFiles, fetchFolders, fetchStats]);

  // ─────────────────────────────────────────────────────────────
  //  Playout
  // ─────────────────────────────────────────────────────────────
  const sendToLivePgm = async (file, customTransition, customDuration) => {
    if (!file) return;
    const transition = customTransition || transitionMode;
    const dur = customDuration !== undefined ? customDuration : (transition === 'cut' ? 0 : transitionDuration);
    const payload = { ...file, transition, transitionDuration: dur };
    setPlayoutBusy(true);
    try {
      const res = await fetch(`${API}/playout/pgm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: file.id, transition, transitionDuration: dur }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The file could not be sent to program.');
      setPgmMedia({ id: file.id, name: file.name, type: file.type });
      productionSocket.emit('media:play', payload);
      try {
        const bc = new BroadcastChannel('pixel_perfect_media');
        bc.postMessage({ type: 'play', file: payload, timestamp: Date.now() });
        bc.close();
      } catch (_) {}
      toast.success(`"${file.name}" is live on program ${transition === 'cut' ? 'with a hard cut' : `with a ${dur}ms fade`}.`, { title: 'On air' });
    } catch (err) {
      toast.error(err.message || 'The file could not be sent to program.', { title: 'Playout failed' });
      fetchCurrentPlayout();
    } finally {
      setPlayoutBusy(false);
    }
  };

  const stopLivePgm = async (customTransition, customDuration) => {
    const transition = customTransition || transitionMode;
    const dur = customDuration !== undefined ? customDuration : (transition === 'cut' ? 0 : transitionDuration);
    setPlayoutBusy(true);
    try {
      const res = await fetch(`${API}/playout/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transition, transitionDuration: dur }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The playout could not be stopped.');
      setPgmMedia(null);
      productionSocket.emit('media:stop', { transition, transitionDuration: dur });
      try {
        const bc = new BroadcastChannel('pixel_perfect_media');
        bc.postMessage({ type: 'stop', transition, transitionDuration: dur, timestamp: Date.now() });
        bc.close();
      } catch (_) {}
      toast.info(`Program playout cleared ${transition === 'cut' ? 'with a hard cut' : `over a ${dur}ms fade`}.`, { title: 'Off air' });
    } catch (err) {
      toast.error(err.message || 'The playout could not be stopped.', { title: 'Stop failed' });
    } finally {
      setPlayoutBusy(false);
    }
  };

  // ─────────────────────────────────────────────────────────────
  //  Upload
  // ─────────────────────────────────────────────────────────────
  const uploadFiles = async (fileList) => {
    const list = Array.from(fileList || []);
    if (list.length === 0) return;
    const dest = folder === 'All' ? 'Uncategorized' : folder;
    const formData = new FormData();
    // Folder field must precede files so multer's storage destination sees it.
    formData.append('folder', dest);
    list.forEach((f) => formData.append('files', f));

    setUploading(true);
    setUploadProgress(0);
    try {
      const data = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.upload.addEventListener('progress', (e) => {
          if (e.lengthComputable) setUploadProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
        });
        xhr.onload = () => {
          let body = {};
          try { body = JSON.parse(xhr.responseText || '{}'); } catch (_) {}
          if (xhr.status >= 200 && xhr.status < 300) resolve(body);
          else reject(new Error(body.error || `Upload failed (${xhr.status}).`));
        };
        xhr.onerror = () => reject(new Error('The upload connection was interrupted.'));
        xhr.open('POST', `${API}/upload`);
        xhr.send(formData);
      });
      const count = data.count || list.length;
      toast.success(`${count} file${count === 1 ? '' : 's'} uploaded to ${dest}.`, { title: 'Ingest complete' });
      const firstId = data.files?.[0]?.id;
      if (firstId && (folder === 'All' || folder === dest)) setSelected(firstId);
      await refreshAll();
    } catch (err) {
      toast.error(err.message || 'The upload could not be completed.', { title: 'Upload failed' });
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const onFilePicked = (e) => {
    if (e.target.files?.length) uploadFiles(e.target.files);
    e.target.value = '';
  };

  // Drag & drop (file drags only)
  const hasFileDrag = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const onDragEnter = (e) => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };
  const onDragOver = (e) => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (e) => {
    if (!hasFileDrag(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };
  const onDrop = (e) => {
    if (!hasFileDrag(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    const dropped = e.dataTransfer?.files;
    if (dropped?.length) uploadFiles(dropped);
  };

  // ─────────────────────────────────────────────────────────────
  //  File operations
  // ─────────────────────────────────────────────────────────────
  const openRename = (file) => {
    setRenameTarget(file);
    setRenameValue(file.name || '');
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const clean = renameValue.trim();
    if (!clean) {
      toast.info('Enter a name for this asset.', { title: 'Name required' });
      return;
    }
    if (clean === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    try {
      const res = await fetch(`${API}/${renameTarget.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The file could not be renamed.');
      setRenameTarget(null);
      toast.success(`Renamed to "${clean}".`, { title: 'Asset updated' });
      await fetchFiles();
    } catch (err) {
      toast.error(err.message || 'The file could not be renamed.', { title: 'Rename failed' });
    } finally {
      setRenaming(false);
    }
  };

  const openMove = (file) => {
    setMoveTarget(file);
    setMoveDest(file.folder || folders[0] || 'Uncategorized');
  };

  const submitMove = async () => {
    if (!moveTarget || !moveDest) return;
    if (moveDest === moveTarget.folder) {
      setMoveTarget(null);
      return;
    }
    setMoving(true);
    try {
      const res = await fetch(`${API}/${moveTarget.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder: moveDest }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The file could not be moved.');
      const movedName = moveTarget.name;
      setMoveTarget(null);
      if (folder !== 'All' && folder !== moveDest) setSelected(null);
      toast.success(`"${movedName}" moved to ${moveDest}.`, { title: 'Asset moved' });
      await refreshAll();
    } catch (err) {
      toast.error(err.message || 'The file could not be moved.', { title: 'Move failed' });
    } finally {
      setMoving(false);
    }
  };

  const submitDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.kind === 'folder') {
        const name = deleteTarget.name;
        const res = await fetch(`${API}/folders/${encodeURIComponent(name)}`, { method: 'DELETE' });
        const data = await parseJson(res);
        if (!res.ok) throw new Error(data.error || 'The folder could not be deleted.');
        if (folder === name) {
          setFolder('All');
          if (selectedFile?.folder === name) setSelected(null);
        }
        setDeleteTarget(null);
        toast.info(`"${name}" deleted. Its files were moved to Uncategorized.`, { title: 'Folder removed' });
        await Promise.all([fetchFiles(), fetchFolders(), fetchStats()]);
      } else {
        const file = deleteTarget.file;
        const res = await fetch(`${API}/${file.id}`, { method: 'DELETE' });
        const data = await parseJson(res);
        if (!res.ok) throw new Error(data.error || 'The file could not be deleted.');
        if (selected === file.id) setSelected(null);
        if (pgmMediaId === file.id) {
          setPgmMedia(null);
          productionSocket.emit('media:stop', { transition: 'cut', transitionDuration: 0 });
          try { await fetch(`${API}/playout/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ transition: 'cut', transitionDuration: 0 }) }); } catch (_) {}
        }
        setDeleteTarget(null);
        toast.info(`"${file.name}" was deleted from the library and disk.`, { title: 'Asset removed' });
        await Promise.all([fetchFiles(), fetchFolders(), fetchStats()]);
      }
    } catch (err) {
      toast.error(err.message || 'The item could not be deleted.', { title: 'Delete failed' });
    } finally {
      setDeleting(false);
    }
  };

  const addTag = async (file, rawTag) => {
    const tag = String(rawTag || '').trim();
    if (!file || !tag) return;
    if ((file.tags || []).some((t) => t.toLowerCase() === tag.toLowerCase())) {
      setNewTag('');
      return;
    }
    try {
      const res = await fetch(`${API}/${file.id}/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The tag could not be added.');
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, tags: data.tags || [...(f.tags || []), tag.toLowerCase()] } : f)));
      setNewTag('');
    } catch (err) {
      toast.error(err.message || 'The tag could not be added.', { title: 'Tag failed' });
    }
  };

  const removeTag = async (file, tag) => {
    if (!file) return;
    try {
      const res = await fetch(`${API}/${file.id}/tags/${encodeURIComponent(tag)}`, { method: 'DELETE' });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The tag could not be removed.');
      setFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, tags: data.tags || (f.tags || []).filter((t) => t !== tag) } : f)));
    } catch (err) {
      toast.error(err.message || 'The tag could not be removed.', { title: 'Tag failed' });
    }
  };

  // ─────────────────────────────────────────────────────────────
  //  Folder operations
  // ─────────────────────────────────────────────────────────────
  const openFolderModal = () => {
    setNewFolderName('');
    setFolderModalOpen(true);
  };

  const submitFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean) {
      toast.info('Give the folder a name before creating it.', { title: 'Name required' });
      return;
    }
    setCreatingFolder(true);
    try {
      const res = await fetch(`${API}/folders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The folder could not be created.');
      setFolderModalOpen(false);
      setNewFolderName('');
      toast.success(`"${clean}" is ready for ingest.`, { title: 'Folder created' });
      await Promise.all([fetchFolders(), fetchFiles()]);
    } catch (err) {
      toast.error(err.message || 'The folder could not be created.', { title: 'Folder not created' });
    } finally {
      setCreatingFolder(false);
    }
  };

  const pickFolder = (next) => {
    setFolder(next);
    setSelected(null);
  };

  // ─────────────────────────────────────────────────────────────
  //  Playout queue
  // ─────────────────────────────────────────────────────────────
  const addToPlaylist = (file) => {
    if (!file) return;
    const entry = {
      ...file,
      mediaId: file.id,
      plId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    };
    setPlaylist((prev) => [...prev, entry]);
    toast.success(`"${file.name}" added to the playout queue.`, { title: 'Queued' });
  };

  const removeFromPlaylist = (plId) => {
    const idx = playlist.findIndex((p) => p.plId === plId);
    if (idx === -1) return;
    setPlaylist((prev) => prev.filter((p) => p.plId !== plId));
    setPlayingIdx((cur) => (cur === idx ? -1 : idx < cur ? cur - 1 : cur));
  };

  const clearQueue = () => {
    setPlaylist([]);
    setPlayingIdx(-1);
    setShowSavePlaylist(false);
  };

  const playNext = () => {
    setPlayingIdx((cur) => {
      if (playlist.length === 0) return -1;
      return cur < playlist.length - 1 ? cur + 1 : -1;
    });
  };

  const savePlaylist = async () => {
    const clean = playlistName.trim();
    if (!clean) {
      toast.info('Name the playlist before saving it.', { title: 'Name required' });
      return;
    }
    if (playlist.length === 0) return;
    setSavingPlaylist(true);
    try {
      const res = await fetch(`${API}/playlists`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean, items: playlist }),
      });
      const data = await parseJson(res);
      if (!res.ok) throw new Error(data.error || 'The playlist could not be saved.');
      setPlaylistName('');
      setShowSavePlaylist(false);
      toast.success(`Playlist "${clean}" saved with ${playlist.length} item${playlist.length === 1 ? '' : 's'}.`, { title: 'Rundown saved' });
      fetchPlaylists();
    } catch (err) {
      toast.error(err.message || 'The playlist could not be saved.', { title: 'Save failed' });
    } finally {
      setSavingPlaylist(false);
    }
  };

  const loadPlaylist = (pl) => {
    const items = (pl.items || []).map((item) => ({
      ...item,
      id: item.mediaId || item.id,
      mediaId: item.mediaId || item.id,
      plId: `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    }));
    setPlaylist(items);
    setPlayingIdx(-1);
    setShowSavePlaylist(false);
    toast.success(`Loaded "${pl.name}" into the playout queue.`, { title: 'Rundown loaded' });
  };

  const deleteSavedPlaylist = async (pl) => {
    try {
      const res = await fetch(`${API}/playlists/${pl.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('The saved playlist could not be deleted.');
      toast.info(`Saved playlist "${pl.name}" deleted.`, { title: 'Playlist removed' });
      fetchPlaylists();
    } catch (err) {
      toast.error(err.message || 'The saved playlist could not be deleted.', { title: 'Delete failed' });
    }
  };

  // ─────────────────────────────────────────────────────────────
  //  Derived data
  // ─────────────────────────────────────────────────────────────
  const allCount = stats?.totalFiles ?? Object.values(folderCounts).reduce((sum, n) => sum + (Number(n) || 0), 0);
  const folderCount = (name) => (name === 'All' ? allCount : (folderCounts[name] ?? 0));
  const typeBreakdown = stats?.typeBreakdown || {};
  const totalSize = stats?.totalSize || 0;
  const totalDisk = stats?.diskUsage || 0;
  const hasActiveFilters = folder !== 'All' || typeFilter !== 'all' || searchTerm.trim().length > 0;
  const activeQueueItem = playingIdx >= 0 ? playlist[playingIdx] : null;
  const storageRows = ['video', 'audio', 'image', ...Object.keys(typeBreakdown).filter((k) => !TYPE_META[k])]
    .filter((k) => typeBreakdown[k]);
  const currentFolderTitle = folder === 'All' ? 'All assets' : folder;

  const clearFilters = () => {
    setFolder('All');
    setTypeFilter('all');
    setSearchTerm('');
    setSearchQuery('');
  };

  const refreshLibrary = async () => {
    await refreshAll();
    fetchPlaylists();
  };

  // ─────────────────────────────────────────────────────────────
  //  Render helpers
  // ─────────────────────────────────────────────────────────────
  const renderThumb = (file, extraClass = '') => {
    const meta = metaFor(file.type);
    const TypeIcon = meta.Icon;
    const imgSrc = file.type === 'image' ? previewUrlFor(file) : null;
    return (
      <div className={`mgr-thumb mgr-thumb-${file.type} ${extraClass}`} style={{ '--type-color': meta.color, '--type-mid': meta.mid, '--type-soft': meta.soft }}>
        <span className="mgr-thumb-art"><TypeIcon size={28} strokeWidth={1.5} /></span>
        {imgSrc && (
          <img
            src={imgSrc}
            alt=""
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        )}
        {file.type === 'audio' && (
          <span className="mgr-wave" aria-hidden="true">
            {[38, 62, 48, 86, 58, 34, 74, 54, 92, 44, 68, 36].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}
          </span>
        )}
      </div>
    );
  };

  const renderPgmButtons = (file, variant = 'card') => {
    const live = pgmMediaId === file.id;
    const iconSize = 12;
    if (live) {
      return (
        <button
          type="button"
          className={`mgr-act mgr-act-stop mgr-act-${variant}`}
          onClick={(e) => { e.stopPropagation(); stopLivePgm('cut', 0); }}
          disabled={playoutBusy}
          title="Stop this playout instantly"
        >
          <Square size={iconSize} /> Stop playout
        </button>
      );
    }
    return (
      <>
        <button
          type="button"
          className={`mgr-act mgr-act-cut mgr-act-${variant}`}
          onClick={(e) => { e.stopPropagation(); sendToLivePgm(file, 'cut', 0); }}
          disabled={playoutBusy}
          title={`Cut "${file.name}" straight to program`}
        >
          <Zap size={iconSize} /> Cut
        </button>
        <button
          type="button"
          className={`mgr-act mgr-act-fade mgr-act-${variant}`}
          onClick={(e) => { e.stopPropagation(); sendToLivePgm(file, 'fade', transitionDuration); }}
          disabled={playoutBusy}
          title={`Fade "${file.name}" to program over ${transitionDuration}ms`}
        >
          <Waves size={iconSize} /> Fade
        </button>
      </>
    );
  };

  const openFileMenuAction = (file, e, fn) => {
    e.stopPropagation();
    fn(file);
  };

  return (
    <div className="mgr-page">
      <PageHeader
        icon={FolderOpen}
        title="Media"
        accent="library"
        description="Ingest, organise and play out broadcast assets. Real uploads and demo media share one library, one rundown queue and one live program feed."
        meta={
          <>
            <StatusBadge tone={pgmMediaId ? 'live' : 'neutral'} pulse={Boolean(pgmMediaId)}>
              {pgmMediaId ? 'On air · PGM' : 'Playout standby'}
            </StatusBadge>
            <StatusBadge tone="neutral" dot={false}>
              <HardDrive size={11} /> {stats ? `${stats.totalFiles} assets · ${formatBytes(totalSize)}` : 'Loading library'}
            </StatusBadge>
            <StatusBadge tone="neutral" dot={false}>
              <Folder size={11} /> {folders.length} folders
            </StatusBadge>
            {uploading && <StatusBadge tone="accent" pulse>Uploading {uploadProgress}%</StatusBadge>}
          </>
        }
        actions={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={refreshLibrary} disabled={refreshing}>
              {refreshing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              {refreshing ? 'Syncing...' : 'Sync'}
            </button>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={openFolderModal}>
              <FolderPlus size={15} /> New folder
            </button>
            <button type="button" className="pp-cta" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 size={15} className="spin" /> : <UploadCloud size={15} />}
              {uploading ? `Uploading ${uploadProgress}%` : 'Upload files'}
            </button>
          </>
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        accept="video/*,audio/*,image/*,.mov,.mkv,.mxf,.ts,.flac,.ogg,.m4a,.svg,.tga,.psd,.exr"
        onChange={onFilePicked}
      />

      {/* ── Playout strip ── */}
      <Reveal className="mgr-playbar pp-panel" y={8}>
        <div className="mgr-playbar-left">
          <div className="mgr-playbar-group">
            <span className="pp-eyebrow">Transition</span>
            <div className="mgr-transseg" role="group" aria-label="Default playout transition">
              <button
                type="button"
                className={`mgr-transbtn is-cut ${transitionMode === 'cut' ? 'is-active' : ''}`}
                onClick={() => setTransitionMode('cut')}
                aria-pressed={transitionMode === 'cut'}
              >
                <Zap size={12} /> Cut
              </button>
              <button
                type="button"
                className={`mgr-transbtn is-fade ${transitionMode === 'fade' ? 'is-active' : ''}`}
                onClick={() => setTransitionMode('fade')}
                aria-pressed={transitionMode === 'fade'}
              >
                <Waves size={12} /> Auto fade
              </button>
            </div>
          </div>

          <div className="mgr-playbar-group">
            <span className="pp-eyebrow">Fade duration</span>
            <div className="mgr-durpills" role="group" aria-label="Fade duration">
              {DURATIONS.map((d) => (
                <button
                  key={d.ms}
                  type="button"
                  className={`mgr-durpill ${transitionDuration === d.ms ? 'is-active' : ''}`}
                  onClick={() => setTransitionDuration(d.ms)}
                  aria-pressed={transitionDuration === d.ms}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <p className="mgr-playbar-hint">
            <Info size={12} />
            Each card has explicit Cut and Fade buttons. Stop controls use the selected transition.
          </p>
        </div>

        <div className="mgr-playbar-right">
          {pgmMediaId ? (
            <>
              <div className="mgr-onair" title={pgmName}>
                <span className="mgr-onair-dot" />
                <div>
                  <span className="pp-eyebrow">On air · Program</span>
                  <strong>{pgmName}</strong>
                </div>
              </div>
              <div className="mgr-onair-actions">
                <button type="button" className="mgr-off-cut" onClick={() => stopLivePgm('cut', 0)} disabled={playoutBusy} title="Cut program playout off air instantly">
                  <Square size={12} /> Cut off
                </button>
                <button type="button" className="mgr-off-fade" onClick={() => stopLivePgm('fade', transitionDuration)} disabled={playoutBusy} title={`Fade program playout off air over ${transitionDuration}ms`}>
                  <Waves size={12} /> Fade out
                </button>
              </div>
            </>
          ) : (
            <div className="mgr-standby">
              <span className="mgr-standby-dot" />
              <div>
                <span className="pp-eyebrow">Program playout</span>
                <strong>Standby · nothing on air</strong>
              </div>
            </div>
          )}
        </div>
      </Reveal>

      {/* ── Main workspace ── */}
      <div className="mgr-layout">
        {/* Sidebar */}
        <aside className="mgr-side">
          <Reveal className="mgr-folders pp-panel" y={10}>
            <div className="mgr-panel-head">
              <div className="mgr-panel-title">
                <span className="mgr-panel-icon"><Folder size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Organise</span>
                  <h2>Folders</h2>
                </div>
              </div>
              <button type="button" className="pp-icon-btn mgr-head-icon" onClick={openFolderModal} aria-label="Create folder" title="Create folder">
                <Plus size={15} />
              </button>
            </div>
            <nav className="mgr-folder-list" aria-label="Media folders">
              <button
                type="button"
                className={`mgr-folder ${folder === 'All' ? 'is-active' : ''}`}
                onClick={() => pickFolder('All')}
                aria-current={folder === 'All' ? 'true' : undefined}
              >
                <span className="mgr-folder-icon"><Layers size={13} /></span>
                <span className="mgr-folder-name">All assets</span>
                <span className="mgr-folder-count mono">{folderCount('All')}</span>
              </button>
              {folders.map((name) => {
                const active = folder === name;
                const deletable = name !== 'Uncategorized';
                return (
                  <div key={name} className={`mgr-folder-row ${active ? 'is-active' : ''}`}>
                    <button
                      type="button"
                      className={`mgr-folder ${active ? 'is-active' : ''}`}
                      onClick={() => pickFolder(name)}
                      aria-current={active ? 'true' : undefined}
                    >
                      <span className="mgr-folder-icon"><Folder size={13} /></span>
                      <span className="mgr-folder-name">{name}</span>
                      <span className="mgr-folder-count mono">{folderCount(name)}</span>
                    </button>
                    {deletable && active && (
                      <button
                        type="button"
                        className="mgr-folder-del"
                        onClick={() => setDeleteTarget({ kind: 'folder', name })}
                        aria-label={`Delete folder ${name}`}
                        title="Delete folder (files move to Uncategorized)"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </nav>
          </Reveal>

          <Reveal className="mgr-storage pp-panel" y={10} delay={0.04}>
            <div className="mgr-panel-head">
              <div className="mgr-panel-title">
                <span className="mgr-panel-icon is-soft"><HardDrive size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Capacity</span>
                  <h2>Storage</h2>
                </div>
              </div>
              <span className="mgr-storage-total mono">{formatBytes(totalSize)}</span>
            </div>
            <div className="mgr-storage-body">
              {storageRows.length === 0 && <p className="mgr-storage-empty">No assets yet. Upload a file to see the breakdown.</p>}
              {storageRows.map((type) => {
                const meta = metaFor(type);
                const Icon = meta.Icon;
                const row = typeBreakdown[type];
                const pct = totalSize > 0 ? Math.max(3, Math.round((row.size / totalSize) * 100)) : 0;
                return (
                  <div key={type} className="mgr-storage-row">
                    <div className="mgr-storage-row-top">
                      <span className="mgr-storage-type" style={{ color: meta.color }}><Icon size={12} /> {meta.label}</span>
                      <span className="mgr-storage-nums mono">{row.count} · {formatBytes(row.size)}</span>
                    </div>
                    <div className="mgr-storage-bar"><i style={{ width: `${pct}%`, background: meta.color }} /></div>
                  </div>
                );
              })}
              {stats && (
                <dl className="mgr-storage-facts">
                  <div><dt>Library assets</dt><dd className="mono">{stats.totalFiles}</dd></div>
                  <div><dt>On disk</dt><dd className="mono">{formatBytes(totalDisk)}</dd></div>
                  <div><dt>Folders</dt><dd className="mono">{stats.folderCount ?? folders.length}</dd></div>
                </dl>
              )}
            </div>
          </Reveal>
        </aside>

        {/* Library */}
        <Reveal className="mgr-library pp-panel" y={10} delay={0.03}
          onDragEnter={onDragEnter}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <div className="mgr-lib-head">
            <div className="mgr-lib-title">
              <span className="mgr-lib-title-icon"><FolderOpen size={16} /></span>
              <div>
                <span className="pp-eyebrow">{folder === 'All' ? 'Library' : `Folder · ${folder}`}</span>
                <h2>{currentFolderTitle} <em>{files.length}</em></h2>
              </div>
            </div>
            <div className="mgr-lib-tools">
              <label className="mgr-search">
                <Search size={14} />
                <input
                  className="pp-input"
                  type="search"
                  placeholder="Search files & tags…"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  aria-label="Search files and tags"
                />
                {searchTerm && (
                  <button type="button" className="mgr-search-clear" onClick={() => setSearchTerm('')} aria-label="Clear search">
                    <X size={13} />
                  </button>
                )}
              </label>
              <select className="pp-select mgr-sort" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort files">
                <option value="name">Sort · Name</option>
                <option value="date">Sort · Newest</option>
                <option value="size">Sort · Largest</option>
                <option value="type">Sort · Type</option>
              </select>
              <Segmented options={VIEW_OPTIONS} value={viewMode} onChange={setViewMode} size="sm" ariaLabel="Library view" />
            </div>
          </div>

          <div className="mgr-lib-filters">
            <div className="mgr-typechips" role="group" aria-label="Filter by media type">
              {TYPE_FILTERS.map((tf) => (
                <button
                  key={tf.value}
                  type="button"
                  className={`mgr-typechip ${typeFilter === tf.value ? 'is-active' : ''}`}
                  onClick={() => setTypeFilter(tf.value)}
                  aria-pressed={typeFilter === tf.value}
                >
                  <tf.Icon size={12} /> {tf.label}
                  {tf.value !== 'all' && typeBreakdown[tf.value] && (
                    <em className="mono">{typeBreakdown[tf.value].count}</em>
                  )}
                </button>
              ))}
            </div>
            <div className="mgr-lib-meta">
              {(folder !== 'All' || typeFilter !== 'all' || searchTerm) && (
                <button type="button" className="mgr-clear-filters" onClick={clearFilters}>
                  <X size={12} /> Clear filters
                </button>
              )}
              <span className="mgr-drop-hint"><UploadCloud size={12} /> Drag files anywhere to upload</span>
            </div>
          </div>

          <div className="mgr-lib-body">
            {loading ? (
              <div className="mgr-loading">
                <Loader2 size={20} className="spin" />
                <span>Opening the media library…</span>
              </div>
            ) : files.length === 0 ? (
              <EmptyState
                icon={searchTerm ? Search : FolderOpen}
                title={searchTerm ? 'No assets match this search' : 'This folder is empty'}
                description={
                  searchTerm
                    ? 'Try a shorter phrase, a tag name or clear the active filters.'
                    : folder === 'All'
                      ? 'Upload video, audio or image files, or drop them anywhere in this panel.'
                      : `Upload files straight into "${folder}", or pick another folder from the sidebar.`
                }
                action={
                  <div className="mgr-empty-actions">
                    {hasActiveFilters && (
                      <button type="button" className="pp-cta pp-cta-ghost pp-cta-sm" onClick={clearFilters}>
                        <X size={14} /> Clear filters
                      </button>
                    )}
                    <button type="button" className="pp-cta pp-cta-sm" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
                      <UploadCloud size={14} /> Upload files
                    </button>
                  </div>
                }
              />
            ) : viewMode === 'grid' ? (
              <div className="mgr-grid">
                {files.map((file) => {
                  const meta = metaFor(file.type);
                  const isLive = pgmMediaId === file.id;
                  const isSelected = selected === file.id;
                  return (
                    <article
                      key={file.id}
                      className={`mgr-card mgr-type-${file.type} ${isSelected ? 'is-selected' : ''} ${isLive ? 'is-live' : ''}`}
                      onClick={() => setSelected(file.id)}
                      onDoubleClick={(e) => { if (e.target.closest('button, a')) return; addToPlaylist(file); }}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(file.id); }
                      }}
                      tabIndex={0}
                      role="button"
                      aria-pressed={isSelected}
                      aria-label={`${file.name}, ${meta.label}, ${formatBytes(file.size)}, folder ${file.folder}${isLive ? ', on air' : ''}`}
                    >
                      <div className="mgr-card-media">
                        {renderThumb(file)}
                        <span className="mgr-type-pin" style={{ color: meta.color, background: 'rgba(8, 9, 12, 0.72)' }}>
                          <meta.Icon size={11} /> {meta.label}
                        </span>
                        {file.duration > 0 && (
                          <span className="mgr-duration mono"><Clock size={10} /> {formatDuration(file.duration)}</span>
                        )}
                        {file.isDemo && <span className="mgr-demo">DEMO</span>}
                        {isLive && (
                          <span className="mgr-live"><i /> ON AIR</span>
                        )}
                      </div>
                      <div className="mgr-card-body">
                        <div className="mgr-card-name" title={file.name}>{file.name}</div>
                        <div className="mgr-card-sub">
                          <span className="mono">{formatBytes(file.size)}</span>
                          <i />
                          <span className="mgr-card-folder"><Folder size={10} /> {file.folder}</span>
                        </div>
                        <div className="mgr-card-actions">
                          {renderPgmButtons(file, 'card')}
                          <button
                            type="button"
                            className="mgr-act mgr-act-queue mgr-act-card"
                            onClick={(e) => { e.stopPropagation(); addToPlaylist(file); }}
                            title="Add to playout queue"
                            aria-label={`Add ${file.name} to playout queue`}
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="mgr-tablewrap">
                <div className="mgr-table">
                  <div className="mgr-row mgr-row-head" aria-hidden="true">
                    <span>Asset</span>
                    <span>Type</span>
                    <span>Size</span>
                    <span>Length</span>
                    <span>Folder</span>
                    <span className="mgr-row-actions-head">Playout &amp; actions</span>
                  </div>
                  {files.map((file) => {
                    const meta = metaFor(file.type);
                    const isLive = pgmMediaId === file.id;
                    const isSelected = selected === file.id;
                    return (
                      <div
                        key={file.id}
                        className={`mgr-row ${isSelected ? 'is-selected' : ''} ${isLive ? 'is-live' : ''}`}
                        onClick={() => setSelected(file.id)}
                        onDoubleClick={(e) => { if (e.target.closest('button, a')) return; addToPlaylist(file); }}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(file.id); }
                        }}
                        tabIndex={0}
                        role="button"
                        aria-pressed={isSelected}
                        aria-label={`${file.name}, ${meta.label}, ${formatBytes(file.size)}, folder ${file.folder}${isLive ? ', on air' : ''}`}
                      >
                        <span className="mgr-row-name">
                          <span className="mgr-row-thumb" style={{ '--type-color': meta.color, '--type-mid': meta.mid, '--type-soft': meta.soft }}>
                            {file.type === 'image' && previewUrlFor(file) ? (
                              <img src={previewUrlFor(file)} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                            ) : null}
                            <meta.Icon size={14} />
                          </span>
                          <span className="mgr-row-name-copy">
                            <strong title={file.name}>{file.name}</strong>
                            <span>
                              {file.isDemo && <em className="mgr-mini-tag">DEMO</em>}
                              {isLive && <em className="mgr-mini-tag is-live">LIVE PGM</em>}
                              {(file.tags || []).slice(0, 2).map((t) => <em key={t} className="mgr-mini-tag is-tag">#{t}</em>)}
                            </span>
                          </span>
                        </span>
                        <span className="mgr-row-type" style={{ color: meta.color }}><meta.Icon size={12} /> {meta.label}</span>
                        <span className="mgr-row-cell mono">{formatBytes(file.size)}</span>
                        <span className="mgr-row-cell mono">{formatDuration(file.duration)}</span>
                        <span className="mgr-row-folder" title={file.folder}><Folder size={11} /> {file.folder}</span>
                        <span className="mgr-row-actions">
                          {renderPgmButtons(file, 'row')}
                          <button type="button" className="mgr-iconbtn" onClick={(e) => openFileMenuAction(file, e, addToPlaylist)} title="Add to playout queue" aria-label={`Add ${file.name} to playout queue`}>
                            <Plus size={14} />
                          </button>
                          <button type="button" className="mgr-iconbtn" onClick={(e) => openFileMenuAction(file, e, openRename)} title="Rename asset" aria-label={`Rename ${file.name}`}>
                            <Pencil size={13} />
                          </button>
                          <button type="button" className="mgr-iconbtn" onClick={(e) => openFileMenuAction(file, e, openMove)} title="Move to folder" aria-label={`Move ${file.name} to another folder`}>
                            <FolderInput size={13} />
                          </button>
                          <button type="button" className="mgr-iconbtn is-danger" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ kind: 'file', file }); }} title="Delete asset" aria-label={`Delete ${file.name}`}>
                            <Trash2 size={13} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {dragOver && (
            <div className="mgr-drop" aria-hidden="true">
              <div className="mgr-drop-inner">
                <span className="mgr-drop-icon"><UploadCloud size={26} /></span>
                <strong>Drop files to ingest</strong>
                <span>
                  Video, audio or images · up to 2 GB each · into {folder === 'All' ? 'Uncategorized' : folder}
                </span>
              </div>
            </div>
          )}
        </Reveal>

        {/* Preview + Queue */}
        <div className="mgr-right">
          <Reveal className="mgr-preview pp-panel" y={10} delay={0.05}>
            <div className="mgr-panel-head">
              <div className="mgr-panel-title">
                <span className="mgr-panel-icon"><Eye size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Inspect</span>
                  <h2>Preview</h2>
                </div>
              </div>
              {selectedFile && pgmMediaId === selectedFile.id && <StatusBadge tone="live" pulse>On air</StatusBadge>}
            </div>

            {!selectedFile ? (
              <div className="mgr-preview-empty">
                <span className="mgr-preview-empty-icon"><MonitorPlay size={22} strokeWidth={1.6} /></span>
                <strong>Select an asset to inspect it</strong>
                <p>Preview images, video and audio, edit tags and metadata, or send it straight to program.</p>
                <span className="mgr-preview-tip"><Zap size={11} /> Double-click any card to queue it</span>
              </div>
            ) : (
              <div className="mgr-preview-body">
                <div className={`mgr-viewer mgr-viewer-${selectedFile.type}`}>
                  {previewSrc && !previewError ? (
                    selectedFile.type === 'image' ? (
                      <img src={previewSrc} alt={selectedFile.name} onError={() => setPreviewError(true)} />
                    ) : selectedFile.type === 'video' ? (
                      <video key={selectedFile.id} src={previewSrc} controls playsInline preload="metadata" onError={() => setPreviewError(true)} />
                    ) : (
                      <div className="mgr-audio-viewer">
                        <span className="mgr-viewer-art"><Disc3 size={34} strokeWidth={1.4} /></span>
                        <div className="mgr-audio-wave" aria-hidden="true">
                          {[30, 55, 42, 78, 52, 88, 61, 36, 70, 48, 84, 40, 62, 33, 74, 50, 90, 45, 66, 38, 58, 28].map((h, i) => <i key={i} style={{ height: `${h}%` }} />)}
                        </div>
                        <audio key={selectedFile.id} src={previewSrc} controls preload="metadata" onError={() => setPreviewError(true)} />
                      </div>
                    )
                  ) : (
                    <div className="mgr-viewer-fallback">
                      <span className="mgr-viewer-art" style={{ color: metaFor(selectedFile.type).color }}>
                        {(() => { const I = metaFor(selectedFile.type).Icon; return <I size={30} strokeWidth={1.5} />; })()}
                      </span>
                      <strong>{previewError ? 'Preview could not be loaded' : selectedFile.isDemo ? 'Demo asset' : 'No preview available'}</strong>
                      <span>
                        {previewError
                          ? 'The source file may have moved or is unsupported in this browser.'
                          : selectedFile.isDemo
                            ? 'Generated placeholder · playout shows a graphic on program'
                            : 'The file is not stored on this server'}
                      </span>
                    </div>
                  )}
                  <div className="mgr-viewer-badges">
                    <span className="mgr-viewer-type" style={{ color: metaFor(selectedFile.type).color }}>
                      {selectedFile.type === 'video' ? <Film size={11} /> : selectedFile.type === 'image' ? <ImageIcon size={11} /> : <Music2 size={11} />}
                      {metaFor(selectedFile.type).label}
                    </span>
                    {selectedFile.isDemo && <span className="mgr-viewer-demo">DEMO</span>}
                    {selectedFile.duration > 0 && <span className="mgr-viewer-dur mono">{formatDuration(selectedFile.duration)}</span>}
                  </div>
                </div>

                <div className="mgr-detail">
                  <div className="mgr-detail-name-row">
                    <h3 title={selectedFile.name}>{selectedFile.name}</h3>
                    <button type="button" className="pp-icon-btn mgr-detail-edit" onClick={() => openRename(selectedFile)} aria-label="Rename asset" title="Rename asset">
                      <Pencil size={13} />
                    </button>
                  </div>
                  <dl className="mgr-detail-meta">
                    <div><dt>Folder</dt><dd><Folder size={11} /> {selectedFile.folder}</dd></div>
                    <div><dt>Size</dt><dd className="mono">{formatBytes(selectedFile.size)}</dd></div>
                    <div><dt>Added</dt><dd>{formatDate(selectedFile.created_at)}</dd></div>
                    <div><dt>Source</dt><dd>{selectedFile.hasFile ? 'Server file' : selectedFile.isDemo ? 'Demo asset' : 'Indexed only'}</dd></div>
                  </dl>

                  <div className="mgr-tags">
                    <span className="mgr-tags-label"><Tag size={11} /> Tags</span>
                    <div className="mgr-tag-list">
                      {(selectedFile.tags || []).length === 0 && <span className="mgr-tag-empty">No tags yet</span>}
                      {(selectedFile.tags || []).map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          className="mgr-tag"
                          onClick={() => removeTag(selectedFile, tag)}
                          title={`Remove tag #${tag}`}
                          aria-label={`Remove tag ${tag}`}
                        >
                          #{tag} <X size={11} />
                        </button>
                      ))}
                    </div>
                    <div className="mgr-tag-form">
                      <input
                        className="pp-input"
                        placeholder="Add a tag…"
                        value={newTag}
                        onChange={(e) => setNewTag(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(selectedFile, newTag); } }}
                        aria-label="New tag"
                        maxLength={32}
                      />
                      <button type="button" className="pp-cta pp-cta-ghost pp-cta-sm mgr-tag-add" onClick={() => addTag(selectedFile, newTag)} disabled={!newTag.trim()}>
                        <Plus size={13} /> Add
                      </button>
                    </div>
                  </div>

                  <div className="mgr-detail-playout">
                    <div className="mgr-detail-playout-btns">
                      {pgmMediaId === selectedFile.id ? (
                        <>
                          <button type="button" className="mgr-bigbtn is-stop" onClick={() => stopLivePgm('cut', 0)} disabled={playoutBusy}>
                            <Square size={14} /> Cut off
                          </button>
                          <button type="button" className="mgr-bigbtn is-fadeout" onClick={() => stopLivePgm('fade', transitionDuration)} disabled={playoutBusy}>
                            <Waves size={14} /> Fade out
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" className="mgr-bigbtn is-cut" onClick={() => sendToLivePgm(selectedFile, 'cut', 0)} disabled={playoutBusy}>
                            <Zap size={14} /> Cut to PGM
                          </button>
                          <button type="button" className="mgr-bigbtn is-fade" onClick={() => sendToLivePgm(selectedFile, 'fade', transitionDuration)} disabled={playoutBusy}>
                            <Waves size={14} /> Fade {transitionDuration}ms
                          </button>
                        </>
                      )}
                    </div>
                    <div className="mgr-detail-tools">
                      <button type="button" className="mgr-toolbtn is-primary" onClick={() => addToPlaylist(selectedFile)} title="Add to playout queue">
                        <ListMusic size={13} /> Queue
                      </button>
                      <button type="button" className="mgr-toolbtn" onClick={() => openRename(selectedFile)} title="Rename asset">
                        <Pencil size={13} /> Rename
                      </button>
                      <button type="button" className="mgr-toolbtn" onClick={() => openMove(selectedFile)} title="Move to another folder">
                        <FolderInput size={13} /> Move
                      </button>
                      {selectedFile.hasFile && selectedFile.url && (
                        <a className="mgr-toolbtn is-link" href={selectedFile.url} download={selectedFile.name} title="Download original file">
                          <Download size={13} /> Download
                        </a>
                      )}
                      <button type="button" className="mgr-toolbtn is-danger" onClick={() => setDeleteTarget({ kind: 'file', file: selectedFile })} title="Delete asset">
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </Reveal>

          <Reveal className="mgr-queue pp-panel" y={10} delay={0.08}>
            <div className="mgr-panel-head">
              <div className="mgr-panel-title">
                <span className="mgr-panel-icon"><ListMusic size={14} /></span>
                <div>
                  <span className="pp-eyebrow">Rundown</span>
                  <h2>Playout queue <em>{playlist.length}</em></h2>
                </div>
              </div>
              <div className="mgr-queue-head-actions">
                {playlist.length > 0 && (
                  <>
                    <button
                      type="button"
                      className={`mgr-qhead-btn ${showSavePlaylist ? 'is-active' : ''}`}
                      onClick={() => setShowSavePlaylist((v) => !v)}
                      title="Save queue as playlist"
                      aria-pressed={showSavePlaylist}
                    >
                      <Save size={12} /> Save
                    </button>
                    <button type="button" className="mgr-qhead-btn is-quiet" onClick={clearQueue} title="Clear queue">
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="mgr-queue-body">
              {showSavePlaylist && playlist.length > 0 && (
                <div className="mgr-save-form">
                  <input
                    className="pp-input"
                    placeholder="Playlist name…"
                    value={playlistName}
                    onChange={(e) => setPlaylistName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !savingPlaylist) savePlaylist(); }}
                    autoFocus
                    maxLength={60}
                    aria-label="Playlist name"
                  />
                  <button type="button" className="pp-cta pp-cta-sm" onClick={savePlaylist} disabled={savingPlaylist || !playlistName.trim()}>
                    {savingPlaylist ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Save
                  </button>
                </div>
              )}

              {playlist.length === 0 ? (
                <div className="mgr-queue-empty">
                  <ListMusic size={18} />
                  <strong>Queue is empty</strong>
                  <span>Double-click files or press + to build a rundown.</span>
                </div>
              ) : (
                <div className="mgr-queue-list">
                  {playlist.map((item, i) => {
                    const meta = metaFor(item.type);
                    const active = playingIdx === i;
                    return (
                      <div key={item.plId} className={`mgr-qitem ${active ? 'is-playing' : ''}`}>
                        <span className="mgr-qnum mono">{String(i + 1).padStart(2, '0')}</span>
                        <span className="mgr-qicon" style={{ color: meta.color, background: meta.soft }}>
                          {active ? (
                            <span className="mgr-qbars" aria-hidden="true"><i /><i /><i /></span>
                          ) : (
                            <meta.Icon size={13} />
                          )}
                        </span>
                        <div className="mgr-qcopy">
                          <strong title={item.name}>{item.name}</strong>
                          <span>{meta.label}{item.duration > 0 ? ` · ${formatDuration(item.duration)}` : ''}{active ? ' · cued' : ''}</span>
                        </div>
                        <button
                          type="button"
                          className={`mgr-qbtn is-play ${active ? 'is-active' : ''}`}
                          onClick={() => setPlayingIdx(i)}
                          title={`Cue "${item.name}" in the queue`}
                          aria-label={`Cue ${item.name}`}
                        >
                          <Play size={12} />
                        </button>
                        <button
                          type="button"
                          className="mgr-qbtn is-del"
                          onClick={() => removeFromPlaylist(item.plId)}
                          title="Remove from queue"
                          aria-label={`Remove ${item.name} from queue`}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeQueueItem && (
                <div className="mgr-transport">
                  <button
                    type="button"
                    className="mgr-tbtn"
                    onClick={() => setPlayingIdx((cur) => Math.max(0, cur - 1))}
                    disabled={playingIdx <= 0}
                    aria-label="Previous queued item"
                    title="Previous"
                  >
                    <SkipBack size={13} />
                  </button>
                  <button type="button" className="mgr-tbtn is-stop" onClick={() => setPlayingIdx(-1)} aria-label="Stop queue" title="Stop queue">
                    <Square size={12} />
                  </button>
                  <button type="button" className="mgr-tbtn" onClick={playNext} aria-label="Next queued item" title="Next">
                    <SkipForward size={13} />
                  </button>
                  <div className="mgr-transport-copy">
                    <span className="pp-eyebrow">Cue {playingIdx + 1} of {playlist.length}</span>
                    <strong title={activeQueueItem.name}>{activeQueueItem.name}</strong>
                  </div>
                </div>
              )}

              {savedPlaylists.length > 0 && (
                <div className="mgr-saved">
                  <span className="mgr-saved-label"><Save size={11} /> Saved playlists</span>
                  <div className="mgr-saved-list">
                    {savedPlaylists.map((pl) => (
                      <div key={pl.id} className="mgr-saved-item">
                        <button type="button" className="mgr-saved-load" onClick={() => loadPlaylist(pl)} title={`Load "${pl.name}" into the queue`}>
                          <span className="mgr-saved-icon"><ListMusic size={13} /></span>
                          <span className="mgr-saved-copy">
                            <strong>{pl.name}</strong>
                            <em>{pl.items?.length || 0} item{pl.items?.length === 1 ? '' : 's'} · {formatDate(pl.created_at)}</em>
                          </span>
                          <span className="mgr-saved-open">Load</span>
                        </button>
                        <button
                          type="button"
                          className="mgr-saved-del"
                          onClick={() => deleteSavedPlaylist(pl)}
                          aria-label={`Delete saved playlist ${pl.name}`}
                          title="Delete saved playlist"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Reveal>
        </div>
      </div>

      {/* ── New folder modal ── */}
      <Modal
        open={folderModalOpen}
        onClose={() => { if (!creatingFolder) setFolderModalOpen(false); }}
        eyebrow="Organise library"
        title="New folder"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setFolderModalOpen(false)} disabled={creatingFolder}>Cancel</button>
            <button type="button" className="pp-cta" onClick={submitFolder} disabled={creatingFolder || !newFolderName.trim()}>
              {creatingFolder ? <Loader2 size={14} className="spin" /> : <FolderPlus size={15} />}
              {creatingFolder ? 'Creating...' : 'Create folder'}
            </button>
          </>
        }
      >
        <div className="mgr-modal-form">
          <div className="pp-field">
            <label htmlFor="mgr-folder-name">Folder name</label>
            <div className="pp-input-icon">
              <Folder size={14} />
              <input
                id="mgr-folder-name"
                className="pp-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !creatingFolder) submitFolder(); }}
                placeholder="e.g. Sermon Bumpers"
                maxLength={48}
                autoFocus
              />
            </div>
            <span className="pp-hint">Folders keep uploads tidy. Deleting a folder later moves its assets to Uncategorized.</span>
          </div>
        </div>
      </Modal>

      {/* ── Rename modal ── */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => { if (!renaming) setRenameTarget(null); }}
        eyebrow="Asset metadata"
        title="Rename asset"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setRenameTarget(null)} disabled={renaming}>Cancel</button>
            <button type="button" className="pp-cta" onClick={submitRename} disabled={renaming || !renameValue.trim()}>
              {renaming ? <Loader2 size={14} className="spin" /> : <Check size={15} />}
              {renaming ? 'Saving...' : 'Save name'}
            </button>
          </>
        }
      >
        <div className="mgr-modal-form">
          <div className="pp-field">
            <label htmlFor="mgr-rename-input">Display name</label>
            <div className="pp-input-icon">
              <Pencil size={14} />
              <input
                id="mgr-rename-input"
                className="pp-input"
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !renaming) submitRename(); }}
                maxLength={140}
                autoFocus
              />
            </div>
            <span className="pp-hint">Only the library label changes. The stored file on disk keeps its original filename.</span>
          </div>
        </div>
      </Modal>

      {/* ── Move modal ── */}
      <Modal
        open={Boolean(moveTarget)}
        onClose={() => { if (!moving) setMoveTarget(null); }}
        eyebrow="Organise library"
        title="Move asset"
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setMoveTarget(null)} disabled={moving}>Cancel</button>
            <button
              type="button"
              className="pp-cta"
              onClick={submitMove}
              disabled={moving || !moveDest || moveDest === moveTarget?.folder}
            >
              {moving ? <Loader2 size={14} className="spin" /> : <FolderInput size={15} />}
              {moving ? 'Moving...' : `Move to ${moveDest || 'folder'}`}
            </button>
          </>
        }
      >
        <div className="mgr-modal-form">
          {moveTarget && (
            <p className="mgr-move-file">
              <Folder size={14} /> <strong>{moveTarget.name}</strong> <span>currently in {moveTarget.folder}</span>
            </p>
          )}
          <span className="mgr-move-label">Choose destination folder</span>
          <div className="mgr-move-grid" role="group" aria-label="Destination folder">
            {folders.map((name) => (
              <button
                key={name}
                type="button"
                className={`mgr-move-opt ${moveDest === name ? 'is-active' : ''}`}
                onClick={() => setMoveDest(name)}
                aria-pressed={moveDest === name}
              >
                <Folder size={13} />
                <span>{name}</span>
                {moveDest === name && <Check size={13} />}
              </button>
            ))}
          </div>
        </div>
      </Modal>

      {/* ── Delete confirm modal ── */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        eyebrow={deleteTarget?.kind === 'folder' ? 'Remove folder' : 'Remove asset'}
        title={deleteTarget?.kind === 'folder' ? `Delete folder "${deleteTarget?.name}"?` : 'Delete this asset permanently?'}
        size="sm"
        footer={
          <>
            <button type="button" className="pp-cta pp-cta-ghost" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
            <button type="button" className="pp-cta pp-cta-danger" onClick={submitDelete} disabled={deleting}>
              {deleting ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}
              {deleting ? 'Deleting...' : deleteTarget?.kind === 'folder' ? 'Delete folder' : 'Delete asset'}
            </button>
          </>
        }
      >
        {deleteTarget?.kind === 'folder' ? (
          <div className="mgr-confirm">
            <span className="mgr-confirm-icon is-warn"><AlertTriangle size={19} /></span>
            <p>
              Files inside <strong>{deleteTarget.name}</strong> are kept and moved to <strong>Uncategorized</strong>.
              The folder itself is removed from the library.
            </p>
          </div>
        ) : (
          <div className="mgr-confirm">
            <span className="mgr-confirm-icon is-danger"><Trash2 size={19} /></span>
            <p>
              <strong>{deleteTarget?.file?.name}</strong> will be removed from the library{deleteTarget?.file?.hasFile ? ' and permanently deleted from the server disk' : ''}. This cannot be undone.
            </p>
            {deleteTarget?.file?.id && pgmMediaId === deleteTarget.file.id && (
              <p className="mgr-confirm-warn"><AlertTriangle size={12} /> This asset is currently on air — deleting it also cuts program playout.</p>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
