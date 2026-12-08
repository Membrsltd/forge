import React, { useEffect, useMemo, useRef, useState } from "react";
import { FuiOverlay } from "./FuiOverlay";
import "./mesh-viewer.css";

type MeshViewerProps = {
  open: boolean;
  filePath: string | null;
  label?: string;
  onClose: () => void;
};

type Vec3 = { x: number; y: number; z: number };
type MeshData = {
  vertices: Vec3[];
  edges: Array<[number, number]>;
  center: Vec3;
  size: number;
};

const parseObj = (text: string): MeshData => {
  const vertices: Vec3[] = [];
  const edges: Array<[number, number]> = [];
  const edgeSet = new Set<string>();
  const lines = text.split(/\r?\n/);
  const addEdge = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0) {
      return;
    }
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (edgeSet.has(key)) {
      return;
    }
    edgeSet.add(key);
    edges.push([a, b]);
  };

  const resolveIndex = (raw: string) => {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      return -1;
    }
    if (parsed < 0) {
      return vertices.length + parsed;
    }
    return parsed - 1;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("v ")) {
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 4) {
        const x = Number.parseFloat(parts[1]);
        const y = Number.parseFloat(parts[2]);
        const z = Number.parseFloat(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          vertices.push({ x, y, z });
        }
      }
      continue;
    }
    if (trimmed.startsWith("f ")) {
      const parts = trimmed.split(/\s+/).slice(1);
      const indices = parts
        .map((part) => resolveIndex(part.split("/")[0]))
        .filter((index) => index >= 0);
      if (indices.length < 2) {
        continue;
      }
      for (let i = 0; i < indices.length; i += 1) {
        const a = indices[i];
        const b = indices[(i + 1) % indices.length];
        addEdge(a, b);
      }
    }
  }

  if (vertices.length === 0) {
    return { vertices, edges, center: { x: 0, y: 0, z: 0 }, size: 1 };
  }

  let minX = vertices[0].x;
  let maxX = vertices[0].x;
  let minY = vertices[0].y;
  let maxY = vertices[0].y;
  let minZ = vertices[0].z;
  let maxZ = vertices[0].z;
  vertices.forEach((v) => {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  });

  const size = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const center = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };

  return { vertices, edges, center, size };
};

const parseStl = (text: string): MeshData => {
  const vertices: Vec3[] = [];
  const edges: Array<[number, number]> = [];
  const edgeSet = new Set<string>();
  const addEdge = (a: number, b: number) => {
    if (a === b || a < 0 || b < 0) {
      return;
    }
    const key = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (edgeSet.has(key)) {
      return;
    }
    edgeSet.add(key);
    edges.push([a, b]);
  };

  const lines = text.split(/\r?\n/);
  let faceIndices: number[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("vertex")) {
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 4) {
        const x = Number.parseFloat(parts[1]);
        const y = Number.parseFloat(parts[2]);
        const z = Number.parseFloat(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          vertices.push({ x, y, z });
          faceIndices.push(vertices.length - 1);
        }
      }
      if (faceIndices.length === 3) {
        addEdge(faceIndices[0], faceIndices[1]);
        addEdge(faceIndices[1], faceIndices[2]);
        addEdge(faceIndices[2], faceIndices[0]);
        faceIndices = [];
      }
    }
  }

  if (vertices.length === 0) {
    return { vertices, edges, center: { x: 0, y: 0, z: 0 }, size: 1 };
  }

  let minX = vertices[0].x;
  let maxX = vertices[0].x;
  let minY = vertices[0].y;
  let maxY = vertices[0].y;
  let minZ = vertices[0].z;
  let maxZ = vertices[0].z;
  vertices.forEach((v) => {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    minZ = Math.min(minZ, v.z);
    maxZ = Math.max(maxZ, v.z);
  });

  const size = Math.max(maxX - minX, maxY - minY, maxZ - minZ) || 1;
  const center = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };

  return { vertices, edges, center, size };
};

export const MeshViewer = ({ open, filePath, label, onClose }: MeshViewerProps) => {
  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [rotation, setRotation] = useState({ x: -0.4, y: 0.6 });
  const [zoom, setZoom] = useState(1);
  const [autoRotate, setAutoRotate] = useState(true);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 520 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({
    active: false,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    if (!open || !filePath) {
      setMesh(null);
      setError(null);
      return;
    }
    if (!window.feasibility?.loadModel) {
      setError("Model loader unavailable.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setRotation({ x: -0.4, y: 0.6 });
    setZoom(1);
    window.feasibility
      .loadModel({ filePath })
      .then((result) => {
        if (cancelled) {
          return;
        }
        const format = result.format.toLowerCase();
        if (format === "obj") {
          setMesh(parseObj(result.data));
        } else if (format === "stl") {
          setMesh(parseStl(result.data));
        } else {
          setError(`Unsupported format: ${format}`);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load model.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, filePath]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      entries.forEach((entry) => {
        const { width, height } = entry.contentRect;
        if (width && height) {
          setCanvasSize({ width, height });
        }
      });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);

  useEffect(() => {
    if (!open || !autoRotate) {
      return;
    }
    let frame: number;
    const tick = () => {
      setRotation((prev) => ({ x: prev.x, y: prev.y + 0.006 }));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [open, autoRotate]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !mesh) {
      return;
    }
    canvas.width = canvasSize.width;
    canvas.height = canvasSize.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0b1620";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cosX = Math.cos(rotation.x);
    const sinX = Math.sin(rotation.x);
    const cosY = Math.cos(rotation.y);
    const sinY = Math.sin(rotation.y);
    const scale = (Math.min(canvas.width, canvas.height) * 0.45 * zoom) / mesh.size;
    const depth = mesh.size * 3;

    const project = (vertex: Vec3) => {
      const x0 = vertex.x - mesh.center.x;
      const y0 = vertex.y - mesh.center.y;
      const z0 = vertex.z - mesh.center.z;
      const x1 = x0 * cosY + z0 * sinY;
      const z1 = -x0 * sinY + z0 * cosY;
      const y1 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;
      const perspective = depth / (depth + z2);
      const x = x1 * scale * perspective + canvas.width / 2;
      const y = -y1 * scale * perspective + canvas.height / 2;
      return { x, y };
    };

    ctx.strokeStyle = "rgba(73, 194, 207, 0.85)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    mesh.edges.forEach(([a, b]) => {
      const v1 = mesh.vertices[a];
      const v2 = mesh.vertices[b];
      if (!v1 || !v2) {
        return;
      }
      const p1 = project(v1);
      const p2 = project(v2);
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
    });
    ctx.stroke();
  }, [mesh, rotation, zoom, canvasSize, open]);

  const title = useMemo(() => label ?? "3D preview", [label]);

  if (!open) {
    return null;
  }

  return (
    <div className="mesh-viewer" role="dialog" aria-modal="true">
      <div className="mesh-viewer__backdrop" onClick={onClose} />
      <div className="mesh-viewer__panel">
        <div className="mesh-viewer__header">
          <div>
            <span className="mesh-viewer__kicker">3D model</span>
            <h3>{title}</h3>
          </div>
          <div className="mesh-viewer__actions">
            <button type="button" className="ghost" onClick={() => setAutoRotate((prev) => !prev)}>
              {autoRotate ? "Auto-rotate on" : "Auto-rotate off"}
            </button>
            <button type="button" className="ghost" onClick={() => setRotation({ x: -0.4, y: 0.6 })}>
              Reset view
            </button>
            <button type="button" className="ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="mesh-viewer__body">
          <div
            className="mesh-viewer__canvas"
            ref={containerRef}
            onMouseDown={(event) => {
              dragRef.current = { active: true, x: event.clientX, y: event.clientY };
            }}
            onMouseMove={(event) => {
              if (!dragRef.current.active) {
                return;
              }
              const deltaX = event.clientX - dragRef.current.x;
              const deltaY = event.clientY - dragRef.current.y;
              dragRef.current = { active: true, x: event.clientX, y: event.clientY };
              setRotation((prev) => ({
                x: prev.x + deltaY * 0.006,
                y: prev.y + deltaX * 0.006,
              }));
            }}
            onMouseUp={() => {
              dragRef.current = { active: false, x: 0, y: 0 };
            }}
            onMouseLeave={() => {
              dragRef.current = { active: false, x: 0, y: 0 };
            }}
            onWheel={(event) => {
              event.preventDefault();
              setZoom((prev) => Math.max(0.4, Math.min(2.5, prev - event.deltaY * 0.001)));
            }}
          >
            <canvas ref={canvasRef} />
            <FuiOverlay active />
            {loading && <div className="mesh-viewer__status">Loading mesh...</div>}
            {error && <div className="mesh-viewer__status mesh-viewer__status--error">{error}</div>}
            {!loading && !error && !mesh && (
              <div className="mesh-viewer__status">No mesh data available.</div>
            )}
          </div>
          <div className="mesh-viewer__footer">
            <span>Drag to rotate · Scroll to zoom</span>
            {filePath && <span className="mesh-viewer__path">{filePath}</span>}
          </div>
        </div>
      </div>
    </div>
  );
};
