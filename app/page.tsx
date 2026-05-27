"use client";

import { ChangeEvent, useEffect, useRef, useState } from "react";
import Cropper, { Area } from "react-easy-crop";
import { trackEvent } from "@/lib/analytics";
import Link from "next/link";
import {
  Stage,
  Layer,
  Rect,
  Circle,
  Line,
  Image as KonvaImage,
  Transformer,
  Text,
  Group,
} from "react-konva";
import Konva from "konva";

type CroppedAreaPixels = {
  width: number;
  height: number;
  x: number;
  y: number;
};

type ColorFilters = {
  brightness: number;
  contrast: number;
  saturate: number;
  grayscale: number;
  sepia: number;
};

type FlipState = {
  horizontal: boolean;
  vertical: boolean;
};

type ShapeType = "rectangle" | "circle" | "line";

type Shape = {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  color: string;
  strokeWidth: number;
  filled: boolean;
  opacity: number;
};

type ImageOverlay = {
  id: string;
  src: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
};

type TransformHandle =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "rotate"
  | "center";

const DEFAULT_FILTERS: ColorFilters = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  grayscale: 0,
  sepia: 0,
};

const DEFAULT_FLIPS: FlipState = {
  horizontal: false,
  vertical: false,
};

function buildCssFilter(filters: ColorFilters): string {
  return `brightness(${filters.brightness}%) contrast(${filters.contrast}%) saturate(${filters.saturate}%) grayscale(${filters.grayscale}%) sepia(${filters.sepia}%)`;
}

type EditorSnapshot = {
  // stores the full editing state allowing undo and redo
  id: string;
  createdAt: number;
  selectedImage: string | null;
  editedImage: string | null;
  fileName: string;
  crop: { x: number; y: number };
  zoom: number;
  rotation: number;
  filters: ColorFilters;
  flips: FlipState;
  croppedAreaPixels: CroppedAreaPixels | null;
  shapes: Shape[];
  overlays: ImageOverlay[];
};

type CompactSnapshot = {
  // edit instrucitonss
  id: string;
  createdAt: number;
  fileName: string;
  crop: { x: number; y: number };
  zoom: number;
  rotation: number;
  filters: ColorFilters;
  flips: FlipState;
  croppedAreaPixels: CroppedAreaPixels | null;
  shapes: Shape[];
  overlays: ImageOverlay[];
};

type PersistedHistory = {
  // editorsnapshot + compactsnapshot and current data
  history: CompactSnapshot[];
  historyIndex: number;
  selectedImage: string | null;
  editedImage: string | null;
};

const HISTORY_STORAGE_KEY = "imgeditor.history.v1";
const MAX_HISTORY = 30;

function compactSnapshot(snapshot: EditorSnapshot): CompactSnapshot {
  //   thew lighter version of a photo
  return {
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    fileName: snapshot.fileName,
    crop: snapshot.crop,
    zoom: snapshot.zoom,
    rotation: snapshot.rotation,
    filters: snapshot.filters,
    flips: snapshot.flips,
    croppedAreaPixels: snapshot.croppedAreaPixels,
    shapes: snapshot.shapes,
    overlays: snapshot.overlays,
  };
}

function expandSnapshot(
  snapshot: CompactSnapshot,
  selectedImageValue: string | null,
  editedImageValue: string | null,
): EditorSnapshot {
  return {
    ...snapshot,
    selectedImage: selectedImageValue,
    editedImage: editedImageValue,
  };
}

function createImage(url: string): Promise<HTMLImageElement> {
  //uses ulr for image
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image));
    image.addEventListener("error", (error) => reject(error));
    image.setAttribute("crossOrigin", "anonymous");
    image.src = url;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function getRadianAngle(degreeValue: number) {
  return (degreeValue * Math.PI) / 180;
}

function rotateSize(width: number, height: number, rotation: number) {
  const rotRad = getRadianAngle(rotation);

  return {
    width:
      Math.abs(Math.cos(rotRad) * width) + Math.abs(Math.sin(rotRad) * height),
    height:
      Math.abs(Math.sin(rotRad) * width) + Math.abs(Math.cos(rotRad) * height),
  };
}

async function getCroppedImg( // apply filters to the img
  imageSrc: string,
  pixelCrop: CroppedAreaPixels,
  rotation = 0,
  filters: ColorFilters = DEFAULT_FILTERS,
  flips: FlipState = DEFAULT_FLIPS,
  shapes: Shape[] = [],
  overlays: ImageOverlay[] = [],
): Promise<string> {
  const image = await createImage(imageSrc);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new Error("Canvas context not available");
  }

  const rotRad = getRadianAngle(rotation);
  const { width: bBoxWidth, height: bBoxHeight } = rotateSize(
    image.width,
    image.height,
    rotation,
  );

  canvas.width = bBoxWidth;
  canvas.height = bBoxHeight;

  ctx.translate(bBoxWidth / 2, bBoxHeight / 2);
  ctx.rotate(rotRad);
  ctx.scale(flips.horizontal ? -1 : 1, flips.vertical ? -1 : 1);
  ctx.translate(-image.width / 2, -image.height / 2);
  ctx.filter = buildCssFilter(filters);
  ctx.drawImage(image, 0, 0);
  ctx.filter = "none";

  const croppedCanvas = document.createElement("canvas");
  const croppedCtx = croppedCanvas.getContext("2d");

  if (!croppedCtx) {
    throw new Error("Cropped canvas context not available");
  }

  croppedCanvas.width = pixelCrop.width;
  croppedCanvas.height = pixelCrop.height;

  croppedCtx.drawImage(
    canvas,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    pixelCrop.width,
    pixelCrop.height,
  );

  // Draw shapes on the cropped canvas
  if (shapes.length > 0) {
    // Scale shapes from the 800x800 canvas to the actual crop dimensions
    const canvasSize = 800;
    const scaleX = pixelCrop.width / canvasSize;
    const scaleY = pixelCrop.height / canvasSize;

    shapes.forEach((shape) => {
      const scaledShape: Shape = {
        ...shape,
        x: shape.x * scaleX,
        y: shape.y * scaleY,
        width: shape.width * scaleX,
        height: shape.height * scaleY,
        strokeWidth: Math.max(1, shape.strokeWidth * Math.min(scaleX, scaleY)),
      };
      drawShape(croppedCtx, scaledShape);
    });
  }

  // Draw overlays on the cropped canvas
  if (overlays.length > 0) {
    const canvasSize = 800;
    const scaleX = pixelCrop.width / canvasSize;
    const scaleY = pixelCrop.height / canvasSize;

    for (const overlay of overlays) {
      const scaledOverlay: ImageOverlay = {
        ...overlay,
        x: overlay.x * scaleX,
        y: overlay.y * scaleY,
        width: overlay.width * scaleX,
        height: overlay.height * scaleY,
      };
      await drawImageOverlay(croppedCtx, scaledOverlay);
    }
  }

  return croppedCanvas.toDataURL("image/png");
}

function getShapeCenter(shape: Shape): { x: number; y: number } {
  return {
    x: shape.x + shape.width / 2,
    y: shape.y + shape.height / 2,
  };
}

function drawShape(ctx: CanvasRenderingContext2D, shape: Shape): void {
  ctx.save();
  ctx.globalAlpha = shape.opacity / 100;

  const center = getShapeCenter(shape);
  ctx.translate(center.x, center.y);
  ctx.rotate((shape.rotation * Math.PI) / 180);
  ctx.translate(-center.x, -center.y);

  ctx.strokeStyle = shape.color;
  ctx.fillStyle = shape.color;
  ctx.lineWidth = shape.strokeWidth;

  if (shape.type === "rectangle") {
    if (shape.filled) {
      ctx.fillRect(shape.x, shape.y, shape.width, shape.height);
    } else {
      ctx.strokeRect(shape.x, shape.y, shape.width, shape.height);
    }
  } else if (shape.type === "circle") {
    const radius = Math.min(Math.abs(shape.width), Math.abs(shape.height)) / 2;
    const cx = shape.x + shape.width / 2;
    const cy = shape.y + shape.height / 2;

    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(0, radius), 0, Math.PI * 2);
    if (shape.filled) {
      ctx.fill();
    } else {
      ctx.stroke();
    }
  } else if (shape.type === "line") {
    ctx.beginPath();
    ctx.moveTo(shape.x, shape.y);
    ctx.lineTo(shape.x + shape.width, shape.y + shape.height);
    ctx.stroke();
  }

  ctx.restore();
}

async function drawImageOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: ImageOverlay,
): Promise<void> {
  try {
    const img = await createImage(overlay.src);
    ctx.save();
    ctx.globalAlpha = overlay.opacity / 100;

    const center = {
      x: overlay.x + overlay.width / 2,
      y: overlay.y + overlay.height / 2,
    };
    ctx.translate(center.x, center.y);
    ctx.rotate((overlay.rotation * Math.PI) / 180);
    ctx.translate(-center.x, -center.y);

    ctx.drawImage(img, overlay.x, overlay.y, overlay.width, overlay.height);

    ctx.restore();
  } catch (error) {
    console.error("Failed to draw overlay image:", error);
  }
}

export default function Home() {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [editedImage, setEditedImage] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [filters, setFilters] = useState<ColorFilters>(DEFAULT_FILTERS);
  const [flips, setFlips] = useState<FlipState>(DEFAULT_FLIPS);
  const [croppedAreaPixels, setCroppedAreaPixels] =
    useState<CroppedAreaPixels | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isVideo, setIsVideo] = useState(false);

  // Shape-related state
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [currentTool, setCurrentTool] = useState<ShapeType | "select">(
    "select",
  );
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [shapeColor, setShapeColor] = useState("#000000");
  const [shapeStrokeWidth, setShapeStrokeWidth] = useState(2);
  const [shapeSpaceKey, setShapeSpaceKey] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [drawingShapeId, setDrawingShapeId] = useState<string | null>(null);
  const [isTransforming, setIsTransforming] = useState(false);
  const [transformHandle, setTransformHandle] =
    useState<TransformHandle | null>(null);
  const [transformStart, setTransformStart] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [transformShape, setTransformShape] = useState<Shape | null>(null);

  // Overlay-related state
  const [overlays, setOverlays] = useState<ImageOverlay[]>([]);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(
    null,
  );
  const [selectedOverlayOpacity, setSelectedOverlayOpacity] = useState(100);
  const [isTransformingOverlay, setIsTransformingOverlay] = useState(false);
  const [transformHandleOverlay, setTransformHandleOverlay] =
    useState<TransformHandle | null>(null);
  const [transformStartOverlay, setTransformStartOverlay] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [transformOverlay, setTransformOverlay] = useState<ImageOverlay | null>(
    null,
  );

  const [history, setHistory] = useState<EditorSnapshot[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [isHistoryHydrated, setIsHistoryHydrated] = useState(false);

  const overlayImageLoaded: Record<string, HTMLImageElement> = {};

  // Component to render overlay images
  const OverlayImage = ({
    overlay,
    onTransformEnd,
    onDragEnd,
    onClick,
  }: {
    overlay: ImageOverlay;
    onTransformEnd: (e: Konva.KonvaEventObject<Event>) => void;
    onDragEnd: (e: Konva.KonvaEventObject<DragEvent>) => void;
    onClick: (e: Konva.KonvaEventObject<MouseEvent>) => void;
  }) => {
    const [image, setImage] = useState<HTMLImageElement | null>(null);

    useEffect(() => {
      const img = new globalThis.Image();
      img.onload = () => setImage(img);
      img.src = overlay.src;
    }, [overlay.src]);

    if (!image) return null;

    return (
      <KonvaImage
        id={`overlay-${overlay.id}`}
        image={image}
        x={overlay.x}
        y={overlay.y}
        width={overlay.width}
        height={overlay.height}
        rotation={overlay.rotation}
        opacity={overlay.opacity / 100}
        draggable={true}
        onClick={onClick}
        onDragEnd={onDragEnd}
        onTransformEnd={onTransformEnd}
      />
    );
  };
  const lastCropEventTsRef = useRef(0);
  const lastZoomEventTsRef = useRef(0);
  const lastRotationEventTsRef = useRef(0);
  const lastFilterEventTsRef = useRef(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoObjectUrlRef = useRef<string | null>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const transformerShapeRef = useRef<Konva.Transformer>(null);
  const transformerOverlayRef = useRef<Konva.Transformer>(null);
  const shapeNodesRef = useRef<Record<string, Konva.Shape>>({});
  const overlayNodesRef = useRef<Record<string, Konva.Image>>({});

  const clearVideoObjectUrl = () => {
    if (videoObjectUrlRef.current) {
      URL.revokeObjectURL(videoObjectUrlRef.current);
      videoObjectUrlRef.current = null;
    }
  };

  const drawShapesOnCanvas = () => {
    // Konva handles rendering automatically
  };

  useEffect(() => {
    // Auto-attach shapes and overlays to transformer when selected
    if (selectedShapeId && transformerShapeRef.current && stageRef.current) {
      const selected = stageRef.current.findOne(`#shape-${selectedShapeId}`);
      if (selected) {
        transformerShapeRef.current.nodes([selected]);
      }
    } else if (transformerShapeRef.current) {
      transformerShapeRef.current.nodes([]);
    }

    if (
      selectedOverlayId &&
      transformerOverlayRef.current &&
      stageRef.current
    ) {
      const selected = stageRef.current.findOne(
        `#overlay-${selectedOverlayId}`,
      );
      if (selected) {
        transformerOverlayRef.current.nodes([selected]);
      }
    } else if (transformerOverlayRef.current) {
      transformerOverlayRef.current.nodes([]);
    }
  }, [selectedShapeId, selectedOverlayId]);

  // Initialize croppedAreaPixels when image is loaded
  useEffect(() => {
    if (selectedImage && !croppedAreaPixels) {
      // Set default crop to the full canvas size
      setCroppedAreaPixels({
        width: 800,
        height: 800,
        x: 0,
        y: 0,
      });
    }
  }, [selectedImage]);

  const filterCss = buildCssFilter(filters);
  const cropperTransform = `translate(${crop.x}px, ${crop.y}px) rotate(${rotation}deg) scale(${zoom}) scaleX(${flips.horizontal ? -1 : 1}) scaleY(${flips.vertical ? -1 : 1})`;
  const videoTransform = `rotate(${rotation}deg) scale(${zoom}) scaleX(${flips.horizontal ? -1 : 1}) scaleY(${flips.vertical ? -1 : 1})`;

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < history.length - 1;

  const applySnapshot = (snapshot: EditorSnapshot) => {
    setSelectedImage(snapshot.selectedImage);
    setEditedImage(snapshot.editedImage);
    setFileName(snapshot.fileName);
    setCrop(snapshot.crop);
    setZoom(snapshot.zoom);
    setRotation(snapshot.rotation);
    setFilters(snapshot.filters ?? DEFAULT_FILTERS);
    setFlips(snapshot.flips ?? DEFAULT_FLIPS);
    setCroppedAreaPixels(snapshot.croppedAreaPixels);
    setShapes(snapshot.shapes ?? []);
    setOverlays(snapshot.overlays ?? []);
    setSelectedShapeId(null);
    setSelectedOverlayId(null);
  };

  const buildSnapshot = (
    overrides: Partial<EditorSnapshot> = {},
  ): EditorSnapshot => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
    selectedImage,
    editedImage,
    fileName,
    crop,
    zoom,
    rotation,
    filters,
    flips,
    croppedAreaPixels,
    shapes,
    overlays,
    ...overrides,
  });

  const pushSnapshot = (snapshot: EditorSnapshot) => {
    const base = history.slice(0, historyIndex + 1);
    const next = [...base, snapshot];
    const trimmed =
      next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;

    setHistory(trimmed);
    setHistoryIndex(trimmed.length - 1);
  };

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(HISTORY_STORAGE_KEY);

      if (!raw) {
        setIsHistoryHydrated(true);
        return;
      }

      const parsed = JSON.parse(raw) as PersistedHistory;

      if (
        !Array.isArray(parsed.history) ||
        typeof parsed.historyIndex !== "number"
      ) {
        setIsHistoryHydrated(true);
        return;
      }

      const clampedIndex = Math.max(
        -1,
        Math.min(parsed.historyIndex, parsed.history.length - 1),
      );

      const expandedHistory = parsed.history.map((item, index) =>
        expandSnapshot(
          item,
          parsed.selectedImage ?? null,
          index === clampedIndex ? (parsed.editedImage ?? null) : null,
        ),
      );

      setHistory(expandedHistory);
      setHistoryIndex(clampedIndex);

      if (clampedIndex >= 0) {
        applySnapshot(expandedHistory[clampedIndex]);
        trackEvent("history", "history_restore");
      }
    } catch (error) {
      console.error("Failed to load editor history", error);
    } finally {
      setIsHistoryHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHistoryHydrated) {
      return;
    }

    const compactHistory = history.map(compactSnapshot);

    const payloads: PersistedHistory[] = [
      {
        history: compactHistory,
        historyIndex,
        selectedImage,
        editedImage,
      },
      {
        history: compactHistory,
        historyIndex,
        selectedImage,
        editedImage: null,
      },
      {
        history: compactHistory,
        historyIndex,
        selectedImage: null,
        editedImage: null,
      },
      {
        history: compactHistory.slice(-5),
        historyIndex: Math.min(historyIndex, 4),
        selectedImage: null,
        editedImage: null,
      },
    ];

    let saved = false;
    for (const payload of payloads) {
      try {
        sessionStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(payload));
        saved = true;
        break;
      } catch {
        // Try smaller payload variants to avoid storage quota crashes.
      }
    }

    if (!saved) {
      console.warn("Could not persist history due to storage quota limits.");
    }
  }, [history, historyIndex, isHistoryHydrated, selectedImage, editedImage]);

  useEffect(() => {
    return () => {
      clearVideoObjectUrl();
    };
  }, []);

  const handleImageChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    const fileNameLower = file.name.toLowerCase();
    const isVideoFile =
      file.type.startsWith("video/") ||
      /\.(mp4|webm|mov|m4v|avi|mkv|ogv)$/i.test(fileNameLower);
    const isImageFile =
      file.type.startsWith("image/") ||
      /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(fileNameLower);

    if (!isImageFile && !isVideoFile) {
      alert("Please upload a valid image or video file.");
      event.target.value = "";
      return;
    }

    try {
      if (isVideoFile) {
        clearVideoObjectUrl();
        const objectUrl = URL.createObjectURL(file);
        videoObjectUrlRef.current = objectUrl;

        setSelectedImage(objectUrl);
        setEditedImage(null);
        setFileName(file.name);
        setCrop({ x: 0, y: 0 });
        setZoom(1);
        setRotation(0);
        setFilters(DEFAULT_FILTERS);
        setFlips(DEFAULT_FLIPS);
        setCroppedAreaPixels(null);
        setShapes([]);
        setSelectedShapeId(null);
        setOverlays([]);
        setSelectedOverlayId(null);
        setCurrentTool("select");
        setIsVideo(true);
        trackEvent("uploader", "upload_video");

        event.target.value = "";
        return;
      } else {
        clearVideoObjectUrl();
        const dataUrl = await fileToDataUrl(file);

        setSelectedImage(dataUrl);
        setEditedImage(null);
        setFileName(file.name);
        setCrop({ x: 0, y: 0 });
        setZoom(1);
        setRotation(0);
        setFilters(DEFAULT_FILTERS);
        setFlips(DEFAULT_FLIPS);
        setCroppedAreaPixels(null);
        setShapes([]);
        setSelectedShapeId(null);
        setOverlays([]);
        setSelectedOverlayId(null);
        setCurrentTool("select");
        setIsVideo(false);
        trackEvent("uploader", "upload_image");
      }

      const initialSnapshot: EditorSnapshot = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: Date.now(),
        selectedImage: await fileToDataUrl(file),
        editedImage: null,
        fileName: file.name,
        crop: { x: 0, y: 0 },
        zoom: 1,
        rotation: 0,
        filters: DEFAULT_FILTERS,
        flips: DEFAULT_FLIPS,
        croppedAreaPixels: null,
        shapes: [],
        overlays: [],
      };

      pushSnapshot(initialSnapshot);
    } catch (error) {
      console.error(error);
      alert("Failed to process the file. Please try again.");
    }
  };

  const onCropComplete = (_croppedArea: Area, croppedPixels: Area) => {
    setCroppedAreaPixels({
      width: Math.round(croppedPixels.width),
      height: Math.round(croppedPixels.height),
      x: Math.round(croppedPixels.x),
      y: Math.round(croppedPixels.y),
    });

    const now = Date.now();
    if (now - lastCropEventTsRef.current > 1000) {
      trackEvent("cropper", "crop_change");
      lastCropEventTsRef.current = now;
    }
  };

  const handleZoomChange = (value: number) => {
    setZoom(value);
    const now = Date.now();
    if (now - lastZoomEventTsRef.current > 700) {
      trackEvent("slider", "zoom_change");
      lastZoomEventTsRef.current = now;
    }
  };

  const handleRotationChange = (value: number) => {
    setRotation(value);
    const now = Date.now();
    if (now - lastRotationEventTsRef.current > 700) {
      trackEvent("slider", "rotation_change");
      lastRotationEventTsRef.current = now;
    }
  };

  const handleFilterChange = (key: keyof ColorFilters, value: number) => {
    // key is like brughtness contrast and value is 1-100
    setFilters((prev) => ({ ...prev, [key]: value })); //updates only new change in filter
    const now = Date.now();
    if (now - lastFilterEventTsRef.current > 700) {
      // checks if event in 700ms
      trackEvent("slider", "filter_change"); // for fashboard analydyics
      lastFilterEventTsRef.current = now; // for timestamp image update
    }
  };

  const handleResetFilters = () => {
    // resets the filters to default valsues
    setFilters(DEFAULT_FILTERS);
    trackEvent("editor", "reset_filters");
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    // This is now handled by Konva event handlers on the stage
  };

  // Handle shape selection
  const handleShapeClick = (
    e: Konva.KonvaEventObject<MouseEvent>,
    shapeId: string,
  ) => {
    e.cancelBubble = true;
    setSelectedShapeId(shapeId);
    setSelectedOverlayId(null);
  };

  // Handle overlay selection
  const handleOverlayClick = (
    e: Konva.KonvaEventObject<MouseEvent>,
    overlayId: string,
  ) => {
    e.cancelBubble = true;
    setSelectedOverlayId(overlayId);
    setSelectedShapeId(null);
  };

  // Handle stage click to deselect
  const handleStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.target === stageRef.current) {
      setSelectedShapeId(null);
      setSelectedOverlayId(null);
    }
  };

  // Handle mouse down on stage for drawing shapes
  const handleStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (currentTool === "select" || !stageRef.current) {
      handleStageClick(e);
      return;
    }

    const pos = stageRef.current.getPointerPosition();
    if (!pos) return;

    if (
      currentTool === "rectangle" ||
      currentTool === "circle" ||
      currentTool === "line"
    ) {
      const newShapeId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const newShape: Shape = {
        id: newShapeId,
        type: currentTool,
        x: pos.x,
        y: pos.y,
        width: 0,
        height: 0,
        rotation: 0,
        color: shapeColor,
        strokeWidth: shapeStrokeWidth,
        filled: false,
        opacity: 100,
      };
      setShapes((prev) => [...prev, newShape]);
      setDrawingShapeId(newShapeId);
      setDrawStart(pos);
      setIsDrawing(true);
    }
  };

  // Handle mouse move on stage for drawing shapes
  const handleStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (!isDrawing || !drawStart || !drawingShapeId || !stageRef.current)
      return;

    const pos = stageRef.current.getPointerPosition();
    if (!pos) return;

    const width = pos.x - drawStart.x;
    const height = pos.y - drawStart.y;

    setShapes((prev) =>
      prev.map((shape) => {
        if (shape.id === drawingShapeId) {
          return {
            ...shape,
            width: width,
            height: height,
          };
        }
        return shape;
      }),
    );
  };

  // Handle mouse up on stage for drawing shapes
  const handleStageMouseUp = () => {
    if (isDrawing && drawingShapeId) {
      setIsDrawing(false);
      setDrawStart(null);
      setDrawingShapeId(null);
      const nextSnapshot = buildSnapshot();
      pushSnapshot(nextSnapshot);
      trackEvent("editor", "shape_created");
    }
  };

  // Handle shape transform end
  const handleShapeTransformEnd = (
    e: Konva.KonvaEventObject<Event>,
    shapeId: string,
  ) => {
    const node = e.target as Konva.Shape;
    const updatedShapes = shapes.map((shape) =>
      shape.id === shapeId
        ? {
            ...shape,
            x: node.x(),
            y: node.y(),
            width: node.width() * node.scaleX(),
            height: node.height() * node.scaleY(),
            rotation: node.rotation(),
          }
        : shape,
    );
    setShapes(updatedShapes);
    const nextSnapshot = buildSnapshot({ shapes: updatedShapes });
    pushSnapshot(nextSnapshot);
    trackEvent("editor", "shape_transformed");
  };

  // Handle overlay transform end
  const handleOverlayTransformEnd = (
    e: Konva.KonvaEventObject<Event>,
    overlayId: string,
  ) => {
    const node = e.target as Konva.Image;
    const updatedOverlays = overlays.map((overlay) =>
      overlay.id === overlayId
        ? {
            ...overlay,
            x: node.x(),
            y: node.y(),
            width: node.width() * node.scaleX(),
            height: node.height() * node.scaleY(),
            rotation: node.rotation(),
          }
        : overlay,
    );
    setOverlays(updatedOverlays);
    const nextSnapshot = buildSnapshot({ overlays: updatedOverlays });
    pushSnapshot(nextSnapshot);
    trackEvent("editor", "overlay_transformed");
  };

  // Handle overlay drag end (when dragging to move, not transform)
  const handleOverlayDragEnd = (
    e: Konva.KonvaEventObject<DragEvent>,
    overlayId: string,
  ) => {
    const node = e.target as Konva.Image;
    const updatedOverlays = overlays.map((overlay) =>
      overlay.id === overlayId
        ? {
            ...overlay,
            x: node.x(),
            y: node.y(),
          }
        : overlay,
    );
    setOverlays(updatedOverlays);
    const nextSnapshot = buildSnapshot({ overlays: updatedOverlays });
    pushSnapshot(nextSnapshot);
    trackEvent("editor", "overlay_moved");
  };

  const handleCreateShape = (type: ShapeType) => {
    if (currentTool === type) {
      setCurrentTool("select");
    } else {
      setCurrentTool(type);
      setSelectedShapeId(null);
    }
  };

  const handleDeleteSelectedShape = () => {
    if (selectedShapeId) {
      setShapes((prev) => prev.filter((shape) => shape.id !== selectedShapeId));
      setSelectedShapeId(null);
      const nextSnapshot = buildSnapshot();
      pushSnapshot(nextSnapshot);
      trackEvent("editor", "shape_deleted");
    }
  };

  const handleAddOverlay = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const dataUrl = await fileToDataUrl(file);
      const newOverlay: ImageOverlay = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        src: dataUrl,
        x: 50,
        y: 50,
        width: 150,
        height: 150,
        rotation: 0,
        opacity: 100,
      };
      setOverlays((prev) => [...prev, newOverlay]);
      setSelectedOverlayId(newOverlay.id);
      const nextSnapshot = buildSnapshot({
        overlays: [...overlays, newOverlay],
      });
      pushSnapshot(nextSnapshot);
      trackEvent("editor", "overlay_added");
    } catch (error) {
      console.error("Failed to add overlay:", error);
      alert("Failed to add overlay image.");
    }
    event.target.value = "";
  };

  const handleDeleteSelectedOverlay = () => {
    if (selectedOverlayId) {
      setOverlays((prev) =>
        prev.filter((overlay) => overlay.id !== selectedOverlayId),
      );
      setSelectedOverlayId(null);
      const nextSnapshot = buildSnapshot();
      pushSnapshot(nextSnapshot);
      trackEvent("editor", "overlay_deleted");
    }
  };

  const handleToggleFlipHorizontal = () => {
    setFlips((prev) => ({ ...prev, horizontal: !prev.horizontal }));
    trackEvent("editor", "flip_horizontal");
  };

  const handleToggleFlipVertical = () => {
    setFlips((prev) => ({ ...prev, vertical: !prev.vertical }));
    trackEvent("editor", "flip_vertical");
  };

  const handleApplyEdits = async () => {
    if (isVideo) {
      trackEvent("editor", "apply_video_effects");
      return;
    }

    if (!selectedImage || !croppedAreaPixels) {
      return;
    }

    const start = performance.now();

    try {
      setIsProcessing(true);
      const cropped = await getCroppedImg(
        selectedImage,
        croppedAreaPixels,
        rotation,
        filters,
        flips,
        shapes,
        overlays,
      );

      setEditedImage(cropped);

      const nextSnapshot = buildSnapshot({
        editedImage: cropped,
      });
      pushSnapshot(nextSnapshot);

      const durationMs = performance.now() - start;
      trackEvent("editor", "apply_edits", durationMs);
    } catch (error) {
      console.error(error);
      alert("Failed to process image.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleUndo = () => {
    if (!canUndo) {
      return;
    }

    const nextIndex = historyIndex - 1;
    setHistoryIndex(nextIndex);
    applySnapshot(history[nextIndex]);
    trackEvent("history", "undo");
  };

  const handleRedo = () => {
    if (!canRedo) {
      return;
    }

    const nextIndex = historyIndex + 1;
    setHistoryIndex(nextIndex);
    applySnapshot(history[nextIndex]);
    trackEvent("history", "redo");
  };

  return (
    <main className="min-h-screen bg-zinc-100 px-6 py-12 text-zinc-900">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 rounded-3xl bg-white p-8 shadow-lg">
        <div className="space-y-3">
          <h1 className="text-4xl font-bold">Image & Video Editor</h1>
          <p className="text-lg text-zinc-600">
            Select an image or video, edit it, and then download the final
            version.
          </p>
          <Link
            href="/analytics"
            className="inline-flex rounded-full border border-zinc-300 px-4 py-2 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100"
          >
            Open Analytics Dashboard
          </Link>
        </div>

        {!selectedImage && (
          <label className="flex min-h-55 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 px-6 text-center transition hover:border-zinc-500 hover:bg-zinc-100">
            <span className="mb-3 text-xl font-semibold">
              Choose an image or video
            </span>
            <span className="text-sm text-zinc-500">
              PNG, JPG, WEBP, MP4, WebM and other image/video files are
              supported
            </span>
            <input
              type="file"
              accept="image/*,video/*"
              onChange={handleImageChange}
              className="hidden"
            />
          </label>
        )}

        {selectedImage && (
          <div className="grid gap-8 lg:grid-cols-[1.4fr_0.9fr]">
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
              <p className="mb-4 text-lg font-semibold">
                {isVideo ? "Video Player" : "Edit image"}
              </p>

              <div className="relative h-105 overflow-hidden rounded-xl bg-black">
                {isVideo ? (
                  <div className="flex flex-col h-full">
                    <video
                      ref={videoRef}
                      src={selectedImage}
                      controls
                      className="h-full w-full object-contain"
                      style={{
                        filter: filterCss,
                        transform: videoTransform,
                        transformOrigin: "center center",
                      }}
                    />
                  </div>
                ) : (
                  <div className="relative w-full h-full">
                    <Cropper
                      image={selectedImage}
                      crop={crop}
                      zoom={zoom}
                      rotation={rotation}
                      aspect={1}
                      style={{ mediaStyle: { filter: filterCss } }}
                      transform={cropperTransform}
                      onCropChange={setCrop}
                      onZoomChange={handleZoomChange}
                      onRotationChange={handleRotationChange}
                      onCropComplete={onCropComplete}
                    />
                    <Stage
                      ref={stageRef}
                      width={800}
                      height={800}
                      onMouseDown={handleStageMouseDown}
                      onMouseMove={handleStageMouseMove}
                      onMouseUp={handleStageMouseUp}
                      onMouseLeave={handleStageMouseUp}
                      className="absolute inset-0"
                      style={{
                        cursor:
                          currentTool === "select" ? "default" : "crosshair",
                      }}
                    >
                      <Layer>
                        {/* Render shapes */}
                        {shapes.map((shape) => {
                          if (shape.type === "rectangle") {
                            return (
                              <Rect
                                key={shape.id}
                                id={`shape-${shape.id}`}
                                x={shape.x}
                                y={shape.y}
                                width={shape.width}
                                height={shape.height}
                                fill={
                                  shape.filled ? shape.color : "transparent"
                                }
                                stroke={shape.color}
                                strokeWidth={shape.strokeWidth}
                                rotation={shape.rotation}
                                opacity={shape.opacity / 100}
                                draggable={currentTool === "select"}
                                onClick={(e) => handleShapeClick(e, shape.id)}
                                onTransformEnd={(e) =>
                                  handleShapeTransformEnd(e, shape.id)
                                }
                              />
                            );
                          } else if (shape.type === "circle") {
                            const radius =
                              Math.min(
                                Math.abs(shape.width),
                                Math.abs(shape.height),
                              ) / 2;
                            return (
                              <Circle
                                key={shape.id}
                                id={`shape-${shape.id}`}
                                x={shape.x + shape.width / 2}
                                y={shape.y + shape.height / 2}
                                radius={Math.max(0, radius)}
                                fill={
                                  shape.filled ? shape.color : "transparent"
                                }
                                stroke={shape.color}
                                strokeWidth={shape.strokeWidth}
                                rotation={shape.rotation}
                                opacity={shape.opacity / 100}
                                draggable={currentTool === "select"}
                                onClick={(e) => handleShapeClick(e, shape.id)}
                                onTransformEnd={(e) =>
                                  handleShapeTransformEnd(e, shape.id)
                                }
                              />
                            );
                          } else if (shape.type === "line") {
                            return (
                              <Line
                                key={shape.id}
                                id={`shape-${shape.id}`}
                                points={[
                                  shape.x,
                                  shape.y,
                                  shape.x + shape.width,
                                  shape.y + shape.height,
                                ]}
                                stroke={shape.color}
                                strokeWidth={shape.strokeWidth}
                                rotation={shape.rotation}
                                opacity={shape.opacity / 100}
                                draggable={currentTool === "select"}
                                onClick={(e) => handleShapeClick(e, shape.id)}
                                onTransformEnd={(e) =>
                                  handleShapeTransformEnd(e, shape.id)
                                }
                              />
                            );
                          }
                          return null;
                        })}

                        {/* Transformer for shapes */}
                        <Transformer
                          ref={transformerShapeRef}
                          enabledAnchors={[
                            "top-left",
                            "top-center",
                            "top-right",
                            "middle-left",
                            "middle-right",
                            "bottom-left",
                            "bottom-center",
                            "bottom-right",
                          ]}
                          rotateEnabled={true}
                          rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
                        />

                        {/* Render overlays (rendered last so they're on top) */}
                        {overlays.map((overlay) => (
                          <OverlayImage
                            key={overlay.id}
                            overlay={overlay}
                            onClick={(e) => handleOverlayClick(e, overlay.id)}
                            onDragEnd={(e) =>
                              handleOverlayDragEnd(e, overlay.id)
                            }
                            onTransformEnd={(e) =>
                              handleOverlayTransformEnd(e, overlay.id)
                            }
                          />
                        ))}

                        {/* Transformer for overlays */}
                        <Transformer
                          ref={transformerOverlayRef}
                          enabledAnchors={[
                            "top-left",
                            "top-center",
                            "top-right",
                            "middle-left",
                            "middle-right",
                            "bottom-left",
                            "bottom-center",
                            "bottom-right",
                          ]}
                          rotateEnabled={true}
                          rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
                        />
                      </Layer>
                    </Stage>
                  </div>
                )}
              </div>

              <div className="mt-6 space-y-4">
                {!isVideo && (
                  <div>
                    <p className="mb-3 text-sm font-semibold">Shape Tools</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleCreateShape("rectangle")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                          currentTool === "rectangle"
                            ? "bg-blue-600 text-white"
                            : "border border-zinc-300 text-zinc-700 hover:bg-zinc-100"
                        }`}
                      >
                        Rectangle
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateShape("circle")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                          currentTool === "circle"
                            ? "bg-blue-600 text-white"
                            : "border border-zinc-300 text-zinc-700 hover:bg-zinc-100"
                        }`}
                      >
                        Circle
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateShape("line")}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition ${
                          currentTool === "line"
                            ? "bg-blue-600 text-white"
                            : "border border-zinc-300 text-zinc-700 hover:bg-zinc-100"
                        }`}
                      >
                        Line
                      </button>
                    </div>
                  </div>
                )}

                {!isVideo && (
                  <div>
                    <p className="mb-3 text-sm font-semibold">Overlays</p>
                    <label className="flex rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100 cursor-pointer w-fit">
                      + Add Image Overlay
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleAddOverlay}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                {!isVideo && selectedShapeId && (
                  <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4">
                    <p className="text-sm font-semibold text-zinc-800">
                      Shape Properties
                    </p>

                    <div>
                      <label className="mb-2 block text-sm font-medium">
                        Color
                      </label>
                      <input
                        type="color"
                        value={shapeColor}
                        onChange={(e) => setShapeColor(e.target.value)}
                        className="h-10 w-full rounded-lg border border-zinc-300 cursor-pointer"
                      />
                    </div>

                    <div>
                      <label className="mb-2 block text-sm font-medium">
                        Stroke Width ({shapeStrokeWidth}px)
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        step={1}
                        value={shapeStrokeWidth}
                        onChange={(e) =>
                          setShapeStrokeWidth(Number(e.target.value))
                        }
                        className="w-full"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleDeleteSelectedShape}
                      className="rounded-full border border-red-300 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50"
                    >
                      Delete Shape
                    </button>
                  </div>
                )}

                {!isVideo && selectedOverlayId && (
                  <div className="space-y-4 rounded-xl border border-orange-200 bg-orange-50 p-4">
                    <p className="text-sm font-semibold text-orange-800">
                      Overlay Properties
                    </p>

                    <div>
                      <label className="mb-2 block text-sm font-medium">
                        Opacity ({selectedOverlayOpacity}%)
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={selectedOverlayOpacity}
                        onChange={(e) => {
                          const newOpacity = Number(e.target.value);
                          setSelectedOverlayOpacity(newOpacity);
                          setOverlays((prev) =>
                            prev.map((overlay) =>
                              overlay.id === selectedOverlayId
                                ? { ...overlay, opacity: newOpacity }
                                : overlay,
                            ),
                          );
                        }}
                        className="w-full"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleDeleteSelectedOverlay}
                      className="rounded-full border border-red-300 px-4 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-50"
                    >
                      Delete Overlay
                    </button>
                  </div>
                )}

                {!isVideo && (
                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Zoom
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.1}
                      value={zoom}
                      onChange={(event) =>
                        handleZoomChange(Number(event.target.value))
                      }
                      className="w-full"
                    />
                  </div>
                )}

                {isVideo && (
                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Zoom
                    </label>
                    <input
                      type="range"
                      min={1}
                      max={3}
                      step={0.1}
                      value={zoom}
                      onChange={(event) =>
                        handleZoomChange(Number(event.target.value))
                      }
                      className="w-full"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-2 block text-sm font-medium">
                    Rotation
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={1}
                    value={rotation}
                    onChange={(event) =>
                      handleRotationChange(Number(event.target.value))
                    }
                    className="w-full"
                  />
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleToggleFlipHorizontal}
                    className={`rounded-full border px-4 py-2 text-xs font-semibold transition ${flips.horizontal ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100"}`}
                  >
                    Mirror horizontal
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleFlipVertical}
                    className={`rounded-full border px-4 py-2 text-xs font-semibold transition ${flips.vertical ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 text-zinc-700 hover:bg-zinc-100"}`}
                  >
                    Mirror vertical
                  </button>
                </div>

                <div className="space-y-4 rounded-xl border border-zinc-200 bg-white p-4">
                  <p className="text-sm font-semibold text-zinc-800">
                    Color filters
                  </p>

                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="rounded-full border border-zinc-300 px-4 py-2 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-100"
                  >
                    Reset filters
                  </button>

                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Brightness ({filters.brightness}%)
                    </label>
                    <input
                      type="range"
                      min={50}
                      max={150}
                      step={1}
                      value={filters.brightness}
                      onChange={(event) =>
                        handleFilterChange(
                          "brightness",
                          Number(event.target.value),
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Contrast ({filters.contrast}%)
                    </label>
                    <input
                      type="range"
                      min={50}
                      max={150}
                      step={1}
                      value={filters.contrast}
                      onChange={(event) =>
                        handleFilterChange(
                          "contrast",
                          Number(event.target.value),
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Saturation ({filters.saturate}%)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={filters.saturate}
                      onChange={(event) =>
                        handleFilterChange(
                          "saturate",
                          Number(event.target.value),
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Grayscale ({filters.grayscale}%)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={filters.grayscale}
                      onChange={(event) =>
                        handleFilterChange(
                          "grayscale",
                          Number(event.target.value),
                        )
                      }
                      className="w-full"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-medium">
                      Sepia ({filters.sepia}%)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={filters.sepia}
                      onChange={(event) =>
                        handleFilterChange("sepia", Number(event.target.value))
                      }
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handleApplyEdits}
                    disabled={isProcessing || isVideo}
                    className="rounded-full bg-zinc-900 px-5 py-3 text-sm font-semibold text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:bg-zinc-400"
                  >
                    {isVideo
                      ? "Video edits are live"
                      : isProcessing
                        ? "Processing..."
                        : "Apply edits"}
                  </button>

                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    className="rounded-full border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Undo
                  </button>

                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={!canRedo}
                    className="rounded-full border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Redo
                  </button>

                  <label className="cursor-pointer rounded-full border border-zinc-300 px-5 py-3 text-sm font-semibold text-zinc-700 transition hover:bg-zinc-100">
                    Choose another image or video
                    <input
                      type="file"
                      accept="image/*,video/*"
                      onChange={handleImageChange}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
              <p className="mb-2 text-lg font-semibold">Result</p>
              <p className="mb-4 text-sm text-zinc-500">
                {fileName ? `Current file: ${fileName}` : "No file selected"}
              </p>

              {isVideo && selectedImage ? (
                <video
                  src={selectedImage}
                  controls
                  className="w-full rounded-xl border border-zinc-200 bg-white object-contain"
                  style={{
                    filter: filterCss,
                    transform: videoTransform,
                    transformOrigin: "center center",
                  }}
                />
              ) : editedImage ? (
                <img
                  src={editedImage}
                  alt="Edited preview"
                  className="w-full rounded-xl border border-zinc-200 bg-white object-contain"
                />
              ) : (
                <div className="flex min-h-80 items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-white text-sm text-zinc-500">
                  {isVideo
                    ? "Video effects are applied live while playing"
                    : "Apply edits to see the final preview"}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
