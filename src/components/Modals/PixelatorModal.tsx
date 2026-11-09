import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import DraggableModal from './DraggableModal';
import EyedropperModal from './EyedropperModal';
import GeoPixelsPaletteModal from './GeoPixelsPaletteModal';
import GradientPickerModal from './GradientPickerModal';
import GroupNoiseModal from './GroupNoiseModal';
import SamplingMaskModal from './SamplingMaskModal';
import { useStackedLayout } from '../../hooks/useIsMobile';
import useCompositorStore from '../../store/compositorStore';
import { Layer } from '../../types/compositor.types';
import PixelatorWorker from '../../workers/pixelator.worker?worker';

interface PixelatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  layer: Layer;
}

const GEOPIXELS_PALETTE = [
  "#FFFFFF", "#F4F59F", "#FFCA3A", "#FF9F1C", "#FF595E", "#E71D36", "#F3BBC2", "#FF85A1", "#BD637D", "#CDB4DB", "#6A4C93", "#4D194D", "#A8D0DC", "#2EC4B6", "#1A535C", "#6D9DCD", "#1982C4", "#A1C181", "#8AC926", "#A0A0A0", "#6B4226", "#505050", "#CFD078", "#145A7A", "#8B1D24", "#C07F7A", "#C49A6C", "#5B7B1C", "#000000"
];

const WPLACE_PALETTE = [
  "#000000", "#3C3C3C", "#787878", "#AAAAAA", "#D2D2D2", "#FFFFFF", "#600018", "#A50E1E", "#ED1C24", "#FA8072", "#E45C1A", "#FF7F27", "#F6AA09", "#F9DD3B", "#FFFABC", "#9C8431", "#C5AD31", "#E8D45F", "#4A6B3A", "#5A944A", "#84C573", "#0EB968", "#13E67B", "#87FF5E", "#0C816E", "#10AEA6", "#13E1BE", "#0F799F", "#60F7F2", "#BBFAF2", "#28509E", "#4093E4", "#7DC7FF", "#4D31B8", "#6B50F6", "#99B1FB", "#4A4284", "#7A71C4", "#B5AEF1", "#780C99", "#AA38B9", "#E09FF9", "#CB007A", "#EC1F80", "#F38DA9", "#9B5249", "#D18078", "#FAB6A4", "#684634", "#95682A", "#DBA463", "#7B6352", "#9C846B", "#D6B594", "#D18051", "#F8B277", "#FFC5A5", "#6D643F", "#948C6B", "#CDC59E", "#333941", "#6D758D", "#B3B9D1"
];

const WPLACE_FREE_PALETTE = [
  "#000000", "#3C3C3C", "#787878", "#D2D2D2", "#FFFFFF", "#600018", "#ED1C24", "#FF7F27", "#F6AA09", "#F9DD3B", "#FFFABC", "#0EB968", "#13E67B", "#87FF5E", "#0C816E", "#10AEA6", "#13E1BE", "#60F7F2", "#28509E", "#4093E4", "#6B50F6", "#99B1FB", "#780C99", "#AA38B9", "#E09FF9", "#CB007A", "#EC1F80", "#F38DA9", "#684634", "#95682A", "#F8B277"
];

const WIN95_256_PALETTE = [
  "#000000", "#800000", "#008000", "#808000", "#000080", "#800080", "#008080", "#C0C0C0", "#C0DCC0", "#A6CAF0", "#2A3FAA", "#2A3FFF", "#2A5F00", "#2A5F55", "#2A5FAA", "#2A5FFF", "#2A7F00", "#2A7F55", "#2A7FAA", "#2A7FFF", "#2A9F00", "#2A9F55", "#2A9FAA", "#2A9FFF", "#2ABF00", "#2ABF55", "#2ABFAA", "#2ABFFF", "#2ADF00", "#2ADF55", "#2ADFAA", "#2ADFFF", "#2AFF00", "#2AFF55", "#2AFFAA", "#2AFFFF", "#550000", "#550055", "#5500AA", "#5500FF", "#551F00", "#551F55", "#551FAA", "#551FFF", "#553F00", "#553F55", "#553FAA", "#553FFF", "#555F00", "#555F55", "#555FAA", "#555FFF", "#557F00", "#557F55", "#557FAA", "#557FFF", "#559F00", "#559F55", "#559FAA", "#559FFF", "#55BF00", "#55BF55", "#55BFAA", "#55BFFF", "#55DF00", "#55DF55", "#55DFAA", "#55DFFF", "#55FF00", "#55FF55", "#55FFAA", "#55FFFF", "#7F0000", "#7F0055", "#7F00AA", "#7F00FF", "#7F1F00", "#7F1F55", "#7F1FAA", "#7F1FFF", "#7F3F00", "#7F3F55", "#7F3FAA", "#7F3FFF", "#7F5F00", "#7F5F55", "#7F5FAA", "#7F5FFF", "#7F7F00", "#7F7F55", "#7F7FAA", "#7F7FFF", "#7F9F00", "#7F9F55", "#7F9FAA", "#7F9FFF", "#7FBF00", "#7FBF55", "#7FBFAA", "#7FBFFF", "#7FDF00", "#7FDF55", "#7FDFAA", "#7FDFFF", "#7FFF00", "#7FFF55", "#7FFFAA", "#7FFFFF", "#AA0000", "#AA0055", "#AA00AA", "#AA00FF", "#AA1F00", "#AA1F55", "#AA1FAA", "#AA1FFF", "#AA3F00", "#AA3F55", "#AA3FAA", "#AA3FFF", "#AA5F00", "#AA5F55", "#AA5FAA", "#AA5FFF", "#AA7F00", "#AA7F55", "#AA7FAA", "#AA7FFF", "#AA9F00", "#AA9F55", "#AA9FAA", "#AA9FFF", "#AABF00", "#AABF55", "#AABFAA", "#AABFFF", "#AADF00", "#AADF55", "#AADFAA", "#AADFFF", "#AAFF00", "#AAFF55", "#AAFFAA", "#AAFFFF", "#D40000", "#D40055", "#D400AA", "#D400FF", "#D41F00", "#D41F55", "#D41FAA", "#D41FFF", "#D43F00", "#D43F55", "#D43FAA", "#D43FFF", "#D45F00", "#D45F55", "#D45FAA", "#D45FFF", "#D47F00", "#D47F55", "#D47FAA", "#D47FFF", "#D49F00", "#D49F55", "#D49FAA", "#D49FFF", "#D4BF00", "#D4BF55", "#D4BFAA", "#D4BFFF", "#D4DF00", "#D4DF55", "#D4DFAA", "#D4DFFF", "#D4FF00", "#D4FF55", "#D4FFAA", "#D4FFFF", "#FF0055", "#FF00AA", "#FF1F00", "#FF1F55", "#FF1FAA", "#FF1FFF", "#FF3F00", "#FF3F55", "#FF3FAA", "#FF3FFF", "#FF5F00", "#FF5F55", "#FF5FAA", "#FF5FFF", "#FF7F00", "#FF7F55", "#FF7FAA", "#FF7FFF", "#FF9F00", "#FF9F55", "#FF9FAA", "#FF9FFF", "#FFBF00", "#FFBF55", "#FFBFAA", "#FFBFFF", "#FFDF00", "#FFDF55", "#FFDFAA", "#FFDFFF", "#FFFF55", "#FFFFAA", "#CCCCFF", "#FFCCFF", "#33FFFF", "#66FFFF", "#99FFFF", "#CCFFFF", "#007F00", "#007F55", "#007FAA", "#007FFF", "#009F00", "#009F55", "#009FAA", "#009FFF", "#00BF00", "#00BF55", "#00BFAA", "#00BFFF", "#00DF00", "#00DF55", "#00DFAA", "#00DFFF", "#00FF55", "#00FFAA", "#2A0000", "#2A0055", "#2A00AA", "#2A00FF", "#2A1F00", "#2A1F55", "#2A1FAA", "#2A1FFF", "#2A3F00", "#2A3F55", "#FFFBF0", "#A0A0A4", "#808080", "#FF0000", "#00FF00", "#FFFF00", "#0000FF", "#FF00FF", "#00FFFF", "#FFFFFF"
];

const PRESET_PALETTES = [
  { label: 'Geopixels Base', palette: GEOPIXELS_PALETTE },
  { label: 'WPlace Free', palette: WPLACE_FREE_PALETTE },
  { label: 'WPlace All', palette: WPLACE_PALETTE },
  { label: 'Win95 256-color', palette: WIN95_256_PALETTE },
];

const COLOR_MATCH_ALGORITHMS = [
  { value: 'oklab', label: 'OKLab (perceptual)', desc: 'Modern perceptual — best all-round accuracy' },
  { value: 'ciede2000', label: 'CIEDE2000', desc: 'Gold standard — great for skin tones and gradients' },
  { value: 'cie94', label: 'CIE94 (graphics)', desc: 'Industry standard — weights chroma/hue over lightness' },
  { value: 'cie76', label: 'CIE76 (euclidean)', desc: 'Simple Euclidean in Lab space — fast but less accurate' },
  { value: 'redmean', label: 'Redmean (turbo)', desc: 'Fastest — weighted RGB, no color space conversion needed' },
];

const DITHER_ALGORITHMS = [
  { value: 'none', label: 'None (Nearest Color)' },
  { value: 'floyd-steinberg', label: 'Floyd-Steinberg' },
  { value: 'burkes', label: 'Burkes' },
  { value: 'stucki', label: 'Stucki' },
  { value: 'sierra-2', label: 'Sierra-2' },
  { value: 'sierra-lite', label: 'Sierra Lite' },
  { value: 'atkinson', label: 'Atkinson' },
  { value: 'jarvis', label: 'Jarvis-Judice-Ninke' },
  { value: 'shiau-fan', label: 'Shiau-Fan' },
  { value: 'blue-noise', label: 'Blue Noise (IGN)' },
  { value: 'bayer-4x4', label: 'Bayer 4x4' },
  { value: 'bayer-8x8', label: 'Bayer 8x8' },
  { value: 'halftone-dot', label: 'Halftone Dot' },
  { value: 'diagonal-line', label: 'Diagonal Line' },
  { value: 'cross-hatch', label: 'Cross Hatch' },
  { value: 'grid', label: 'Grid' },
];

const COMMON_HEIGHTS = [
  64, 100, 128, 150, 200, 250, 256, 300, 350, 400, 450, 500,
  512, 550, 600, 650, 700, 750, 800, 850, 900, 950, 1000
];

/** Saved Pixelator settings: free-form JSON kept in localStorage. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each value is checked before it is applied
type PresetSettings = Record<string, any>;

const PixelatorModal: React.FC<PixelatorModalProps> = ({ isOpen, onClose, layer }) => {
  const updateLayer = useCompositorStore((state) => state.updateLayer);
  const layers = useCompositorStore((state) => state.project.layers);
  const cropCanvasToLayers = useCompositorStore((state) => state.cropCanvasToLayers);
  // Stack panes on a portrait phone; a landscape phone keeps them side by side
  const isStacked = useStackedLayout();

  // State
  const [targetHeight, setTargetHeight] = useState<number>(128);
  const [targetWidth, setTargetWidth] = useState<number>(128);
  const [originalHeight, setOriginalHeight] = useState<number>(128);
  const [originalWidth, setOriginalWidth] = useState<number>(128);
  const [aspectRatioLocked, setAspectRatioLocked] = useState<boolean>(true);
  const [displayHeight, setDisplayHeight] = useState(String(128));
  const [displayWidth, setDisplayWidth] = useState(String(128));
  const [resamplingMethod, setResamplingMethod] = useState<'nearest' | 'bilinear' | 'lanczos' | 'pixeloe-nearest' | 'pixeloe-contrast' | 'pixeloe-k-centroid'>('bilinear');
  const [ditherMethod, setDitherMethod] = useState<string>('none');
  const [ditherStrength, setDitherStrength] = useState<number>(100);
  const [preprocessBilateral, setPreprocessBilateral] = useState<boolean>(false);
  const [preprocessBilateralStrength, setPreprocessBilateralStrength] = useState<number>(50);
  const [preprocessEdgeDetect, setPreprocessEdgeDetect] = useState<boolean>(false);
  const [bcsEnabled, setBcsEnabled] = useState<boolean>(false);
  const [paletteMode, setPaletteMode] = useState<'geopixels' | 'wplace' | 'wplace-free' | 'custom' | 'geopixels+custom' | 'preset' | 'none'>('preset');
  const [customPaletteInput, setCustomPaletteInput] = useState<string>('');
  const [selectedPreset, setSelectedPreset] = useState<string>('Geopixels Base');
  const [includeGeopixelsBase, setIncludeGeopixelsBase] = useState<boolean>(true);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [resultDimensions, setResultDimensions] = useState<{ width: number; height: number } | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(1);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(null);
  const [isPaletteVisualizationOpen, setIsPaletteVisualizationOpen] = useState(true);
  const [isPaletteOpen, setIsPaletteOpen] = useState<boolean>(true);
  const [useKmeans, setUseKmeans] = useState<boolean>(false);
  const [kmeansColors, setKmeansColors] = useState<number>(16);
  const [suggestedColors, setSuggestedColors] = useState<string[]>([]);
  const [suggestCount, setSuggestCount] = useState<number>(8);
  const [isSuggesting, setIsSuggesting] = useState<boolean>(false);
  const [preferDistinctColors, setPreferDistinctColors] = useState<boolean>(true);
  const [hasSemiTransparent, setHasSemiTransparent] = useState<boolean>(false);
  const [autoUpdate, setAutoUpdate] = useState<boolean>(true);
  const [colorStats, setColorStats] = useState<Map<string, { count: number, percent: number }>>(new Map());
  const [hoveredColor, setHoveredColor] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number, y: number } | null>(null);
  const [generatedPalette, setGeneratedPalette] = useState<string[]>([]);
  const [hasInitialFit, setHasInitialFit] = useState<boolean>(false);
  const [pinFitToScreen, setPinFitToScreen] = useState<boolean>(true);
  const [filterTrivialColors, setFilterTrivialColors] = useState<boolean>(false);
  const [trivialThreshold, setTrivialThreshold] = useState<number>(0.1);
  const [displayTrivialThreshold, setDisplayTrivialThreshold] = useState<string>('0.1');
  const [trivialThresholdMode, setTrivialThresholdMode] = useState<'percent' | 'pixels'>('percent');

  // Before/After comparison slider (0 = all original, 100 = all pixelated)
  const [comparePosition, setComparePosition] = useState<number>(100);

  // Extra Features State
  const [isExtraFeaturesOpen, setIsExtraFeaturesOpen] = useState<boolean>(false);
  const [brightness, setBrightness] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(0);
  const [saturation, setSaturation] = useState<number>(0);
  const [vibrance, setVibrance] = useState<number>(0);
  const [colorMatchAlgorithm, setColorMatchAlgorithm] = useState<string>('oklab');
  const [preserveDetailThreshold, setPreserveDetailThreshold] = useState<number>(0);

  // PixelOE settings
  const [pixeloeThickness, setPixeloeThickness] = useState<number>(2);
  const [pixeloePatchSize, setPixeloePatchSize] = useState<number>(16);
  const [outlineConsistency, setOutlineConsistency] = useState<boolean>(false);
  const [outlineColors, setOutlineColors] = useState<number>(2);
  const [clusterCleanup, setClusterCleanup] = useState<boolean>(false);
  const [clusterMinSize, setClusterMinSize] = useState<number>(4);

  // Edge detection settings
  const [edgeDetectBlur, setEdgeDetectBlur] = useState<number>(0);
  const [edgeDetectAlgorithm, setEdgeDetectAlgorithm] = useState<'sobel' | 'scharr' | 'laplacian'>('sobel');

  // Sharpening (pre-processing)
  const [preprocessSharpening, setPreprocessSharpening] = useState<boolean>(false);
  const [preprocessSharpeningStrength, setPreprocessSharpeningStrength] = useState<number>(50);

  // Dither quality flags (apply to error-diffusion kernels only)
  const [serpentineDither, setSerpentineDither] = useState<boolean>(true);
  const [gammaCorrectDither, setGammaCorrectDither] = useState<boolean>(false);

  // Context menu state for palette swatches
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; color: string; editing?: boolean; editValue?: string } | null>(null);

  // Highlight color on the preview canvas
  const [highlightColor, setHighlightColor] = useState<string | null>(null);
  const highlightCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewImageDataRef = useRef<ImageData | null>(null);

  // Eyedropper modal state
  const [isEyedropperOpen, setIsEyedropperOpen] = useState<boolean>(false);

  // GeoPixels palette modal state
  const [isGeoPixelsPaletteOpen, setIsGeoPixelsPaletteOpen] = useState<boolean>(false);

  // Gradient picker modal state
  const [isGradientPickerOpen, setIsGradientPickerOpen] = useState<boolean>(false);

  // Group noise modal state
  const [isGroupNoiseOpen, setIsGroupNoiseOpen] = useState<boolean>(false);

  // Sampling mask state
  const [samplingMaskEnabled, setSamplingMaskEnabled] = useState<boolean>(false);
  const [samplingMask, setSamplingMask] = useState<Uint8Array | null>(null);
  const [samplingMaskDims, setSamplingMaskDims] = useState<{ w: number; h: number } | null>(null);
  const [isSamplingMaskModalOpen, setIsSamplingMaskModalOpen] = useState<boolean>(false);

  // Presets state
  const [isPresetsModalOpen, setIsPresetsModalOpen] = useState<boolean>(false);
  const [presets, setPresets] = useState<{ name: string; settings: PresetSettings }[]>([]);
  const [presetName, setPresetName] = useState<string>('');

  const workerRef = useRef<Worker | null>(null);
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const originalImgRef = useRef<HTMLImageElement>(null);
  const compareContainerRef = useRef<HTMLDivElement>(null);
  const isDraggingCompare = useRef<boolean>(false);
  const jobIdRef = useRef<number>(0);
  const [settingsLoaded, setSettingsLoaded] = useState<boolean>(false);

  // Track previous state to restore K-Means when switching back to 'none'
  const wasKmeansEnabledRef = useRef<boolean>(false);
  const prevPaletteModeRef = useRef<string>(paletteMode);
  const debounceTimeRef = useRef<number>(750);

  const analyzePreviewColors = (imageData: ImageData) => {
    previewImageDataRef.current = imageData;
    const data = imageData.data;
    const stats = new Map<string, number>();
    let totalPixels = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];

      if (a === 0) continue; // Skip transparent

      // Convert to hex
      const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
      stats.set(hex, (stats.get(hex) || 0) + 1);
      totalPixels++;
    }

    const result = new Map<string, { count: number, percent: number }>();
    stats.forEach((count, hex) => {
      result.set(hex, {
        count,
        percent: totalPixels > 0 ? (count / totalPixels) * 100 : 0
      });
    });

    setColorStats(result);
  };

  // Helper to (re)create worker with message handler
  const createWorker = useCallback(() => {
    workerRef.current?.terminate();
    const w = new PixelatorWorker();
    w.onmessage = (e) => {
      const { type, imageData, message, suggestions, generatedPalette } = e.data;
      if (type === 'success') {
        const canvas = document.createElement('canvas');
        canvas.width = imageData.width;
        canvas.height = imageData.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.putImageData(imageData, 0, 0);
          setImageDimensions({ width: imageData.width, height: imageData.height });
          setResultDimensions({ width: imageData.width, height: imageData.height });
          if (pinFitToScreen) {
            const newZoom = calculateFitZoom(imageData.width, imageData.height);
            setZoom(newZoom);
          }
          setPreviewImage(canvas.toDataURL());
          analyzePreviewColors(imageData);
          if (generatedPalette) {
            setGeneratedPalette(generatedPalette);
          } else {
            setGeneratedPalette([]);
          }
        }
      } else if (type === 'suggestions') {
        setSuggestedColors(suggestions);
        setIsSuggesting(false);
      } else {
        console.error('Pixelator Worker Error:', message);
        setIsSuggesting(false);
      }
      setIsProcessing(false);
    };
    workerRef.current = w;
    return w;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- calculateFitZoom reads refs; refitting only when the listed values change is intended
  }, [pinFitToScreen]);

  // Initialize Worker
  useEffect(() => {
    createWorker();
    return () => {
      workerRef.current?.terminate();
    };
  }, [createWorker]);

  // Sync display strings when targets change
  useEffect(() => { setDisplayHeight(String(targetHeight)); }, [targetHeight]);
  useEffect(() => { setDisplayWidth(String(targetWidth)); }, [targetWidth]);

  // Load cached custom palette on mount
  useEffect(() => {
    const cached = localStorage.getItem('pixelator_custom_palette');
    if (cached) {
      setCustomPaletteInput(cached);
    }
  }, []);

  // Load persisted settings on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem('pixelator_settings');
      if (raw) {
        const s = JSON.parse(raw);
        if (s.targetHeight != null) setTargetHeight(s.targetHeight);
        if (s.resamplingMethod) setResamplingMethod(s.resamplingMethod);
        if (s.ditherMethod) setDitherMethod(s.ditherMethod);
        if (s.ditherStrength != null) setDitherStrength(s.ditherStrength);
        if (s.preprocessBilateral != null) setPreprocessBilateral(s.preprocessBilateral);
        if (s.preprocessBilateralStrength != null) setPreprocessBilateralStrength(s.preprocessBilateralStrength);
        if (s.preprocessEdgeDetect != null) setPreprocessEdgeDetect(s.preprocessEdgeDetect);
        if (s.bcsEnabled != null) setBcsEnabled(s.bcsEnabled);
        if (s.paletteMode) {
          // Migrate old geopixels+custom to custom
          setPaletteMode(s.paletteMode === 'geopixels+custom' ? 'custom' : s.paletteMode);
        }
        if (s.includeGeopixelsBase != null) setIncludeGeopixelsBase(s.includeGeopixelsBase);
        else if (s.paletteMode === 'geopixels+custom') setIncludeGeopixelsBase(true);
        if (s.selectedPreset != null) setSelectedPreset(s.selectedPreset);
        if (s.useKmeans != null) setUseKmeans(s.useKmeans);
        if (s.kmeansColors != null) setKmeansColors(s.kmeansColors);
        if (s.brightness != null) setBrightness(s.brightness);
        if (s.contrast != null) setContrast(s.contrast);
        if (s.saturation != null) setSaturation(s.saturation);
        if (s.vibrance != null) setVibrance(s.vibrance);
        if (s.colorMatchAlgorithm) setColorMatchAlgorithm(s.colorMatchAlgorithm);
        if (s.preserveDetailThreshold != null) setPreserveDetailThreshold(s.preserveDetailThreshold);
        if (s.filterTrivialColors != null) setFilterTrivialColors(s.filterTrivialColors);
        if (s.trivialThreshold != null) { setTrivialThreshold(s.trivialThreshold); setDisplayTrivialThreshold(String(s.trivialThreshold)); }
        if (s.trivialThresholdMode) setTrivialThresholdMode(s.trivialThresholdMode);
        if (s.pixeloeThickness != null) setPixeloeThickness(s.pixeloeThickness);
        if (s.pixeloePatchSize != null) setPixeloePatchSize(s.pixeloePatchSize);
        if (s.outlineConsistency != null) setOutlineConsistency(s.outlineConsistency);
        if (s.outlineColors != null) setOutlineColors(s.outlineColors);
        if (s.clusterCleanup != null) setClusterCleanup(s.clusterCleanup);
        if (s.clusterMinSize != null) setClusterMinSize(s.clusterMinSize);
        if (s.preprocessSharpening != null) setPreprocessSharpening(s.preprocessSharpening);
        if (s.preprocessSharpeningStrength != null) setPreprocessSharpeningStrength(s.preprocessSharpeningStrength);
        if (s.edgeDetectBlur != null) setEdgeDetectBlur(s.edgeDetectBlur);
        if (s.edgeDetectAlgorithm) setEdgeDetectAlgorithm(s.edgeDetectAlgorithm);
        if (s.serpentineDither != null) setSerpentineDither(s.serpentineDither);
        if (s.gammaCorrectDither != null) setGammaCorrectDither(s.gammaCorrectDither);
        if (s.autoUpdate != null) setAutoUpdate(s.autoUpdate);
        if (s.isPaletteVisualizationOpen != null) setIsPaletteVisualizationOpen(s.isPaletteVisualizationOpen);
        if (s.isExtraFeaturesOpen != null) setIsExtraFeaturesOpen(s.isExtraFeaturesOpen);
      }
    } catch { /* ignore corrupt data */ }
    // Load presets
    try {
      const rawPresets = localStorage.getItem('pixelator_presets');
      if (rawPresets) setPresets(JSON.parse(rawPresets));
    } catch { /* ignore */ }
    setSettingsLoaded(true);
  }, []);

  // Save settings to localStorage whenever they change
  const settingsToSave = useMemo(() => ({
    targetHeight, resamplingMethod, ditherMethod, ditherStrength,
    preprocessBilateral, preprocessBilateralStrength, preprocessEdgeDetect, preprocessSharpening, preprocessSharpeningStrength, bcsEnabled, paletteMode,
    useKmeans, kmeansColors, brightness, contrast, saturation, vibrance,
    colorMatchAlgorithm, preserveDetailThreshold,
    filterTrivialColors, trivialThreshold, trivialThresholdMode,
    pixeloeThickness, pixeloePatchSize, edgeDetectBlur, edgeDetectAlgorithm,
    serpentineDither, gammaCorrectDither,
    outlineConsistency, outlineColors, clusterCleanup, clusterMinSize,
    autoUpdate, isPaletteVisualizationOpen, isExtraFeaturesOpen, includeGeopixelsBase, selectedPreset,
  }), [targetHeight, resamplingMethod, ditherMethod, ditherStrength,
    preprocessBilateral, preprocessBilateralStrength, preprocessEdgeDetect, preprocessSharpening, preprocessSharpeningStrength, bcsEnabled, paletteMode,
    useKmeans, kmeansColors, brightness, contrast, saturation, vibrance,
    colorMatchAlgorithm, preserveDetailThreshold,
    filterTrivialColors, trivialThreshold, trivialThresholdMode,
    pixeloeThickness, pixeloePatchSize, edgeDetectBlur, edgeDetectAlgorithm,
    serpentineDither, gammaCorrectDither,
    outlineConsistency, outlineColors, clusterCleanup, clusterMinSize,
    autoUpdate, isPaletteVisualizationOpen, isExtraFeaturesOpen, includeGeopixelsBase, selectedPreset]);

  useEffect(() => {
    if (!settingsLoaded) return;
    localStorage.setItem('pixelator_settings', JSON.stringify(settingsToSave));
  }, [settingsToSave, settingsLoaded]);

  // Initialize original dimensions from layer
  useEffect(() => {
    if (isOpen && layer.imageData) {
      const img = new Image();
      img.onload = () => {
        setOriginalHeight(img.height);
        setOriginalWidth(img.width);
        // Only reset target dims on first open (don't clobber persisted settings)
        setTargetHeight(h => {
          const newW = Math.round(h * img.width / img.height);
          setTargetWidth(newW);
          setDisplayWidth(String(newW));
          return h;
        });
      };
      img.src = layer.imageData;
    }
  }, [isOpen, layer.imageData]);

  // Save custom palette to localStorage on change
  useEffect(() => {
    if (customPaletteInput.trim()) {
      localStorage.setItem('pixelator_custom_palette', customPaletteInput);
    }
  }, [customPaletteInput]);

  // Helper to parse custom palette
  const getPalette = useCallback(() => {
    if (paletteMode === 'none') return [];
    if (paletteMode === 'geopixels') return GEOPIXELS_PALETTE;
    if (paletteMode === 'wplace') return WPLACE_PALETTE;
    if (paletteMode === 'wplace-free') return WPLACE_FREE_PALETTE;

    // Parse custom input
    const rawInput = customPaletteInput.trim();
    let customColors: string[] = [];

    if (rawInput) {
      // Split by comma, space, or newline to handle various formats
      const parts = rawInput.split(/[\s,]+/).filter(s => s.trim() !== '');

      customColors = parts.map(s => {
        const trimmed = s.trim();

        // Check if it's a decimal integer (e.g. "16777215")
        if (/^\d+$/.test(trimmed)) {
          const decimal = parseInt(trimmed, 10);
          // Ensure it's a valid 24-bit color
          if (decimal >= 0 && decimal <= 16777215) {
            return '#' + decimal.toString(16).padStart(6, '0').toUpperCase();
          }
        }

        // Check if it's a hex code (e.g. "#FFFFFF" or "FFFFFF")
        if (/^#?[0-9A-F]{6}$/i.test(trimmed)) {
          return trimmed.startsWith('#') ? trimmed.toUpperCase() : '#' + trimmed.toUpperCase();
        }

        return null;
      }).filter((c): c is string => c !== null);
    }

    if (paletteMode === 'preset') {
      const found = PRESET_PALETTES.find(p => p.label === selectedPreset);
      return found ? found.palette : [];
    }
    if (paletteMode === 'custom') {
      if (includeGeopixelsBase) {
        const merged = [...GEOPIXELS_PALETTE];
        for (const color of customColors) {
          if (!merged.includes(color.toUpperCase())) merged.push(color.toUpperCase());
        }
        return merged;
      }
      return customColors;
    }
    // Backward compat: old saved settings with geopixels+custom
    if (paletteMode === 'geopixels+custom') {
      const merged = [...GEOPIXELS_PALETTE];
      for (const color of customColors) {
        if (!merged.includes(color.toUpperCase())) merged.push(color.toUpperCase());
      }
      return merged;
    }

    return [];
  }, [paletteMode, customPaletteInput, selectedPreset, includeGeopixelsBase]);

  // Handle K-Means state when palette mode changes
  useEffect(() => {
    // Leaving 'none' mode
    if (prevPaletteModeRef.current === 'none' && paletteMode !== 'none') {
      if (useKmeans) {
        wasKmeansEnabledRef.current = true;
        setUseKmeans(false);
      } else {
        wasKmeansEnabledRef.current = false;
      }
    }
    // Entering 'none' mode
    else if (prevPaletteModeRef.current !== 'none' && paletteMode === 'none') {
      if (wasKmeansEnabledRef.current) {
        setUseKmeans(true);
      }
    }
    // Ensure K-Means is off if not in 'none' mode (cleanup/safety)
    else if (paletteMode !== 'none' && useKmeans) {
      setUseKmeans(false);
    }

    prevPaletteModeRef.current = paletteMode;
  }, [paletteMode, useKmeans]);

  // Trigger Processing
  const processImage = useCallback(() => {
    if (!layer.imageData) return;

    // Cancel any in-flight worker job by terminating and recreating
    createWorker();
    const currentJobId = ++jobIdRef.current;

    setIsProcessing(true);

    // Load image to get ImageData
    const img = new Image();
    img.onload = () => {
      // If another processImage call happened while loading, bail out
      if (currentJobId !== jobIdRef.current) return;

      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, img.width, img.height);

      // Check for semi-transparent pixels
      setHasSemiTransparent(checkForSemiTransparentPixels(imageData));

      const palette = getPalette();

      // Use explicitly set target dimensions (aspect ratio maintained by UI handlers)
      const tw = targetWidth > 0 ? targetWidth : Math.round(targetHeight * img.width / img.height);

      workerRef.current?.postMessage({
        imageData,
        settings: {
          targetWidth: tw,
          targetHeight,
          ditherMethod,
          ditherStrength,
          palette,
          resamplingMethod,
          useKmeans,
          kmeansColors,
          brightness: bcsEnabled ? brightness : 0,
          contrast: bcsEnabled ? contrast : 0,
          saturation: bcsEnabled ? saturation : 0,
          vibrance: bcsEnabled ? vibrance : 0,
          preprocessSharpening,
          preprocessSharpeningStrength,
          preprocessBilateral,
          preprocessBilateralStrength,
          preprocessEdgeDetect,
          filterTrivialColors,
          trivialThreshold,
          trivialThresholdMode,
          colorMatchAlgorithm,
          preserveDetailThreshold: bcsEnabled ? preserveDetailThreshold : 0,
          pixeloeThickness,
          pixeloePatchSize,
          edgeDetectBlur,
          edgeDetectAlgorithm,
          serpentineDither,
          gammaCorrectDither,
          outlineConsistency,
          outlineColors,
          clusterCleanup,
          clusterMinSize,
          colorStats: [],
          samplingMask: samplingMaskEnabled && samplingMask ? Array.from(samplingMask) : null,
          samplingMaskWidth: samplingMaskDims?.w || 0,
          samplingMaskHeight: samplingMaskDims?.h || 0,
        }
      });
    };
    img.src = layer.imageData;

  }, [layer.imageData, targetHeight, targetWidth, ditherMethod, ditherStrength, getPalette, resamplingMethod, useKmeans, kmeansColors, brightness, contrast, saturation, vibrance, bcsEnabled, preprocessSharpening, preprocessSharpeningStrength, preprocessBilateral, preprocessBilateralStrength, preprocessEdgeDetect, filterTrivialColors, trivialThreshold, trivialThresholdMode, colorMatchAlgorithm, preserveDetailThreshold, pixeloeThickness, pixeloePatchSize, edgeDetectBlur, edgeDetectAlgorithm, serpentineDither, gammaCorrectDither, outlineConsistency, outlineColors, clusterCleanup, clusterMinSize, createWorker, samplingMaskEnabled, samplingMask, samplingMaskDims]);

  // Debounced Effect
  useEffect(() => {
    if (!isOpen || !autoUpdate) return;

    const timer = setTimeout(() => {
      processImage();
      debounceTimeRef.current = 750; // Reset to default after execution
    }, debounceTimeRef.current);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    autoUpdate,
    targetHeight,
    targetWidth,
    ditherMethod,
    ditherStrength,
    paletteMode,
    customPaletteInput,
    resamplingMethod,
    useKmeans,
    kmeansColors,
    brightness,
    contrast,
    saturation,
    vibrance,
    bcsEnabled,
    preprocessSharpening,
    preprocessSharpeningStrength,
    preprocessBilateral,
    preprocessBilateralStrength,
    preprocessEdgeDetect,
    filterTrivialColors,
    trivialThreshold,
    trivialThresholdMode,
    colorMatchAlgorithm,
    preserveDetailThreshold,
    pixeloeThickness,
    pixeloePatchSize,
    edgeDetectBlur,
    edgeDetectAlgorithm,
    serpentineDither,
    gammaCorrectDither,
    outlineConsistency,
    outlineColors,
    clusterCleanup,
    clusterMinSize,
    processImage
  ]);

  const handleApply = () => {
    if (previewImage && resultDimensions) {
      updateLayer(layer.id, {
        imageData: previewImage,
        width: resultDimensions.width,
        height: resultDimensions.height
      });
      // Auto-crop canvas when there's only one layer
      if (layers.length === 1) {
        setTimeout(() => { cropCanvasToLayers(); window.fitCanvasToScreen?.(); }, 50);
      }
      onClose();
    }
  };

  const calculateFitZoom = useCallback((width: number, height: number) => {
    if (!previewContainerRef.current) return 1;

    const containerWidth = previewContainerRef.current.clientWidth;
    const containerHeight = previewContainerRef.current.clientHeight;

    // Add some padding (e.g., 40px total)
    const availableWidth = containerWidth - 40;
    const availableHeight = containerHeight - 40;

    if (availableWidth <= 0 || availableHeight <= 0) return 1;

    const scaleX = availableWidth / width;
    const scaleY = availableHeight / height;

    // Use the smaller scale to ensure it fits entirely
    const newZoom = Math.min(scaleX, scaleY);

    return Math.max(0.1, newZoom);
  }, []);

  // Zoom while preserving the current viewport center.
  // Captures the image-space coordinate at the center of the visible scroll area,
  // applies the new zoom, then restores scroll so that same image coord stays centered.
  // Padding (20px around the image content) is accounted for.
  const PREVIEW_PADDING = 20;
  const zoomAtCenter = useCallback((updater: (prev: number) => number) => {
    setZoom(prev => {
      const next = updater(prev);
      const c = previewContainerRef.current;
      if (!c) return next;
      const centerX = c.scrollLeft + c.clientWidth / 2;
      const centerY = c.scrollTop + c.clientHeight / 2;
      const imgX = (centerX - PREVIEW_PADDING) / prev;
      const imgY = (centerY - PREVIEW_PADDING) / prev;
      // Restore scroll after layout updates
      requestAnimationFrame(() => {
        if (!previewContainerRef.current) return;
        const cc = previewContainerRef.current;
        cc.scrollLeft = imgX * next + PREVIEW_PADDING - cc.clientWidth / 2;
        cc.scrollTop = imgY * next + PREVIEW_PADDING - cc.clientHeight / 2;
      });
      return next;
    });
  }, []);

  // Middle-click drag panning on the preview area, mirroring the main canvas behavior.
  const previewPanRef = useRef<{ startX: number; startY: number; startScrollLeft: number; startScrollTop: number } | null>(null);
  const handlePreviewMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Middle click only — left click stays on the compare slider, right click is reserved
    if (e.button !== 1) return;
    const c = previewContainerRef.current;
    if (!c) return;
    e.preventDefault();
    previewPanRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: c.scrollLeft,
      startScrollTop: c.scrollTop,
    };
    const onMove = (ev: MouseEvent) => {
      const p = previewPanRef.current;
      const cc = previewContainerRef.current;
      if (!p || !cc) return;
      cc.scrollLeft = p.startScrollLeft - (ev.clientX - p.startX);
      cc.scrollTop = p.startScrollTop - (ev.clientY - p.startY);
    };
    const onUp = () => {
      previewPanRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const handleZoomIn = () => zoomAtCenter(z => Math.min(z + 0.5, 20));
  const handleZoomOut = () => zoomAtCenter(z => Math.max(z - 0.5, 0.5));
  const handleZoomReset = () => zoomAtCenter(() => 1);
  const handleFitToScreen = useCallback(() => {
    if (!imageDimensions) return;
    setZoom(calculateFitZoom(imageDimensions.width, imageDimensions.height));
  }, [imageDimensions, calculateFitZoom]);

  // Auto-fit on first load or when pinned
  useEffect(() => {
    if (imageDimensions && previewContainerRef.current) {
      if (!hasInitialFit) {
        // Small delay to ensure layout is stable
        setTimeout(() => {
          handleFitToScreen();
          setHasInitialFit(true);
        }, 50);
      }
    }
  }, [imageDimensions, hasInitialFit, handleFitToScreen]);

  const handleHeightReset = () => {
    setTargetHeight(originalHeight);
    setTargetWidth(originalWidth);
  };

  const checkForSemiTransparentPixels = (imageData: ImageData): boolean => {
    const data = imageData.data;
    for (let i = 3; i < data.length; i += 4) {
      const alpha = data[i];
      if (alpha > 0 && alpha < 255) {
        return true;
      }
    }
    return false;
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    setImageDimensions({
      width: img.naturalWidth,
      height: img.naturalHeight,
    });
  };

  // Compute effective palette (after trivial filtering) for suggest colors
  const getEffectivePalette = useCallback(() => {
    const palette = getPalette();
    if (!filterTrivialColors || colorStats.size === 0) return palette;

    const totalPixels = Array.from(colorStats.values()).reduce((s, v) => s + v.count, 0);
    return palette.filter(color => {
      const stats = colorStats.get(color);
      if (!stats) return true;
      if (trivialThresholdMode === 'pixels') return stats.count >= trivialThreshold;
      const percent = totalPixels > 0 ? (stats.count / totalPixels) * 100 : 0;
      return percent >= trivialThreshold;
    });
  }, [getPalette, filterTrivialColors, colorStats, trivialThreshold, trivialThresholdMode]);

  const handleSuggestColors = useCallback(() => {
    if (!workerRef.current || !layer.imageData) return;

    const palette = getEffectivePalette();
    if (palette.length === 0) {
      alert('Please select a palette first to find missing colors.');
      return;
    }

    setIsSuggesting(true);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, img.width, img.height);

      workerRef.current?.postMessage({
        type: 'suggest',
        imageData,
        settings: {
          palette,
          numSuggestions: suggestCount,
          preferDistinct: preferDistinctColors,
          samplingMask: samplingMaskEnabled && samplingMask ? Array.from(samplingMask) : null,
          samplingMaskWidth: samplingMaskDims?.w || 0,
          samplingMaskHeight: samplingMaskDims?.h || 0,
        }
      });
    };
    img.src = layer.imageData;
  }, [layer.imageData, getEffectivePalette, suggestCount, preferDistinctColors, samplingMaskEnabled, samplingMask, samplingMaskDims]);

  const handleAddSuggestedToCustom = () => {
    const existingText = customPaletteInput.trim();
    const newColors = suggestedColors.join(', ');

    if (existingText === '') {
      setCustomPaletteInput(newColors);
    } else {
      setCustomPaletteInput(`${existingText}, ${newColors}`);
    }
  };

  // Remove a color from the palette (switches to custom mode for built-in palettes)
  const handleRemoveColor = useCallback((colorToRemove: string) => {
    const currentPalette = getPalette();
    const surviving = currentPalette.filter(c => c.toUpperCase() !== colorToRemove.toUpperCase());
    if (surviving.length === 0) { setContextMenu(null); return; }
    setCustomPaletteInput(surviving.join(', '));
    if (paletteMode !== 'custom') setPaletteMode('custom');
    setContextMenu(null);
  }, [getPalette, paletteMode]);

  // Replace a color in the palette with a new hex value
  const handleReplaceColor = useCallback((oldColor: string, newHex: string) => {
    const cleaned = newHex.trim().replace(/^#/, '');
    if (!/^[0-9A-Fa-f]{6}$/.test(cleaned)) return;
    const newColor = '#' + cleaned.toUpperCase();
    const currentPalette = getPalette();
    const updated = currentPalette.map(c => c.toUpperCase() === oldColor.toUpperCase() ? newColor : c);
    setCustomPaletteInput(updated.join(', '));
    if (paletteMode !== 'custom') setPaletteMode('custom');
    setContextMenu(null);
  }, [getPalette, paletteMode]);

  // Prune unused colors — remove colors with 0 pixels in the preview
  const handlePruneColors = useCallback(() => {
    if (colorStats.size === 0) return;
    const currentPalette = getPalette();

    const survivingColors = currentPalette.filter(color => {
      const stats = colorStats.get(color);
      return stats != null && stats.count > 0;
    });

    if (survivingColors.length === 0) return;

    setCustomPaletteInput(survivingColors.join(', '));
    if (paletteMode !== 'custom') setPaletteMode('custom');
  }, [colorStats, getPalette, paletteMode]);

  // Click handler for palette swatches — shows action menu
  const handleSwatchContextMenu = useCallback((e: React.MouseEvent, color: string) => {
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, color });
  }, []);

  // Dismiss context menu on click outside
  useEffect(() => {
    if (!contextMenu) return;
    const handler = () => setContextMenu(null);
    window.addEventListener('click', handler);
    window.addEventListener('contextmenu', handler);
    return () => {
      window.removeEventListener('click', handler);
      window.removeEventListener('contextmenu', handler);
    };
  }, [contextMenu]);

  // Pixel highlight overlay — draw when highlightColor changes
  useEffect(() => {
    const canvas = highlightCanvasRef.current;
    const imgData = previewImageDataRef.current;
    if (!canvas || !imgData) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = imgData.width;
    canvas.height = imgData.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!highlightColor) return;

    // Parse hex color to RGB
    const hr = parseInt(highlightColor.slice(1, 3), 16);
    const hg = parseInt(highlightColor.slice(3, 5), 16);
    const hb = parseInt(highlightColor.slice(5, 7), 16);

    const overlay = ctx.createImageData(imgData.width, imgData.height);
    const src = imgData.data;
    const dst = overlay.data;

    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] === 0) continue;
      if (src[i] === hr && src[i + 1] === hg && src[i + 2] === hb) {
        // Matching pixel — bright cyan highlight
        dst[i] = 0; dst[i + 1] = 255; dst[i + 2] = 255; dst[i + 3] = 160;
      } else {
        // Non-matching — dim overlay
        dst[i] = 0; dst[i + 1] = 0; dst[i + 2] = 0; dst[i + 3] = 120;
      }
    }
    ctx.putImageData(overlay, 0, 0);
  }, [highlightColor]);

  // Active color count
  const activeColorCount = useMemo(() => {
    const palette = getPalette();
    if (colorStats.size === 0) return { active: 0, total: palette.length };
    let active = 0;
    for (const color of palette) {
      const stats = colorStats.get(color);
      if (stats && stats.count > 0) active++;
    }
    return { active, total: palette.length };
  }, [getPalette, colorStats]);

  // Reset all settings to defaults
  const handleResetSettings = useCallback(() => {
    setTargetHeight(128);
    setResamplingMethod('bilinear');
    setDitherMethod('none');
    setDitherStrength(100);
    setPreprocessBilateral(false);
    setPreprocessBilateralStrength(50);
    setPreprocessEdgeDetect(false);
    setBcsEnabled(false);
    setPaletteMode('geopixels');
    setUseKmeans(false);
    setKmeansColors(16);
    setBrightness(0);
    setContrast(0);
    setSaturation(0);
    setVibrance(0);
    setColorMatchAlgorithm('oklab');
    setPreserveDetailThreshold(0);
    setFilterTrivialColors(false);
    setTrivialThreshold(0.1);
    setDisplayTrivialThreshold('0.1');
    setTrivialThresholdMode('percent');
    setPixeloeThickness(2);
    setPixeloePatchSize(16);
    setOutlineConsistency(false);
    setOutlineColors(2);
    setClusterCleanup(false);
    setClusterMinSize(4);
    setPreprocessBilateral(false);
    setPreprocessBilateralStrength(50);
    setPreprocessSharpening(false);
    setPreprocessSharpeningStrength(50);
    setPreprocessEdgeDetect(false);
    setBcsEnabled(false);
    setEdgeDetectBlur(0);
    setEdgeDetectAlgorithm('sobel');
    setSerpentineDither(true);
    setGammaCorrectDither(false);
    setAutoUpdate(true);
    setIsPaletteVisualizationOpen(true);
    setIsExtraFeaturesOpen(true);
    setSamplingMaskEnabled(false);
    setSamplingMask(null);
    setSamplingMaskDims(null);
    localStorage.removeItem('pixelator_settings');
  }, []);

  // ─── Preset management ─────────────────────────────────────────────
  const getCurrentSettings = useCallback((): PresetSettings => ({
    targetHeight, resamplingMethod, ditherMethod, ditherStrength,
    preprocessBilateral, preprocessBilateralStrength, preprocessEdgeDetect, preprocessSharpening, preprocessSharpeningStrength, bcsEnabled,
    useKmeans, kmeansColors, brightness, contrast, saturation, vibrance,
    colorMatchAlgorithm, preserveDetailThreshold,
    filterTrivialColors, trivialThreshold, trivialThresholdMode,
    pixeloeThickness, pixeloePatchSize, edgeDetectBlur, edgeDetectAlgorithm,
    serpentineDither, gammaCorrectDither,
    outlineConsistency, outlineColors, clusterCleanup, clusterMinSize,
    autoUpdate, customPaletteInput, selectedPreset, includeGeopixelsBase,
  }), [targetHeight, resamplingMethod, ditherMethod, ditherStrength,
    preprocessBilateral, preprocessBilateralStrength, preprocessEdgeDetect, preprocessSharpening, preprocessSharpeningStrength, bcsEnabled,
    useKmeans, kmeansColors, brightness, contrast, saturation, vibrance,
    colorMatchAlgorithm, preserveDetailThreshold,
    filterTrivialColors, trivialThreshold, trivialThresholdMode,
    pixeloeThickness, pixeloePatchSize, edgeDetectBlur, edgeDetectAlgorithm,
    serpentineDither, gammaCorrectDither,
    outlineConsistency, outlineColors, clusterCleanup, clusterMinSize,
    autoUpdate, customPaletteInput, selectedPreset, includeGeopixelsBase]);

  const savePreset = useCallback((name: string) => {
    if (!name.trim()) return;
    const newPreset = { name: name.trim(), settings: getCurrentSettings() };
    const updated = [...presets, newPreset];
    setPresets(updated);
    localStorage.setItem('pixelator_presets', JSON.stringify(updated));
    setPresetName('');
  }, [getCurrentSettings, presets]);

  const loadPreset = useCallback((settings: PresetSettings) => {
    if (settings.targetHeight != null) setTargetHeight(settings.targetHeight);
    if (settings.resamplingMethod) setResamplingMethod(settings.resamplingMethod);
    if (settings.ditherMethod) setDitherMethod(settings.ditherMethod);
    if (settings.ditherStrength != null) setDitherStrength(settings.ditherStrength);
    if (settings.preprocessBilateral != null) setPreprocessBilateral(settings.preprocessBilateral);
    if (settings.preprocessBilateralStrength != null) setPreprocessBilateralStrength(settings.preprocessBilateralStrength);
    if (settings.preprocessEdgeDetect != null) setPreprocessEdgeDetect(settings.preprocessEdgeDetect);
    if (settings.bcsEnabled != null) setBcsEnabled(settings.bcsEnabled);
    if (settings.paletteMode) setPaletteMode(settings.paletteMode);
    if (settings.useKmeans != null) setUseKmeans(settings.useKmeans);
    if (settings.kmeansColors != null) setKmeansColors(settings.kmeansColors);
    if (settings.brightness != null) setBrightness(settings.brightness);
    if (settings.contrast != null) setContrast(settings.contrast);
    if (settings.saturation != null) setSaturation(settings.saturation);
    if (settings.vibrance != null) setVibrance(settings.vibrance);
    if (settings.colorMatchAlgorithm) setColorMatchAlgorithm(settings.colorMatchAlgorithm);
    if (settings.preserveDetailThreshold != null) setPreserveDetailThreshold(settings.preserveDetailThreshold);
    if (settings.filterTrivialColors != null) setFilterTrivialColors(settings.filterTrivialColors);
    if (settings.trivialThreshold != null) { setTrivialThreshold(settings.trivialThreshold); setDisplayTrivialThreshold(String(settings.trivialThreshold)); }
    if (settings.trivialThresholdMode) setTrivialThresholdMode(settings.trivialThresholdMode);
    if (settings.preprocessBilateral != null) setPreprocessBilateral(settings.preprocessBilateral);
    if (settings.preprocessBilateralStrength != null) setPreprocessBilateralStrength(settings.preprocessBilateralStrength);
    if (settings.preprocessSharpening != null) setPreprocessSharpening(settings.preprocessSharpening);
    if (settings.preprocessSharpeningStrength != null) setPreprocessSharpeningStrength(settings.preprocessSharpeningStrength);
    if (settings.preprocessEdgeDetect != null) setPreprocessEdgeDetect(settings.preprocessEdgeDetect);
    if (settings.bcsEnabled != null) setBcsEnabled(settings.bcsEnabled);
    if (settings.edgeDetectBlur != null) setEdgeDetectBlur(settings.edgeDetectBlur);
    if (settings.edgeDetectAlgorithm) setEdgeDetectAlgorithm(settings.edgeDetectAlgorithm);
    if (settings.outlineConsistency != null) setOutlineConsistency(settings.outlineConsistency);
    if (settings.outlineColors != null) setOutlineColors(settings.outlineColors);
    if (settings.clusterCleanup != null) setClusterCleanup(settings.clusterCleanup);
    if (settings.clusterMinSize != null) setClusterMinSize(settings.clusterMinSize);
    if (settings.serpentineDither != null) setSerpentineDither(settings.serpentineDither);
    if (settings.gammaCorrectDither != null) setGammaCorrectDither(settings.gammaCorrectDither);
    if (settings.autoUpdate != null) setAutoUpdate(settings.autoUpdate);
    if (settings.customPaletteInput != null) setCustomPaletteInput(settings.customPaletteInput);
    if (settings.selectedPreset != null) setSelectedPreset(settings.selectedPreset);
    if (settings.includeGeopixelsBase != null) setIncludeGeopixelsBase(settings.includeGeopixelsBase);
    // Migrate old geopixels+custom profiles
    if (settings.paletteMode === 'geopixels+custom') { setPaletteMode('custom'); setIncludeGeopixelsBase(true); }
    debounceTimeRef.current = 100;
    setIsPresetsModalOpen(false);
  }, []);

  const deletePreset = useCallback((index: number) => {
    const updated = presets.filter((_, i) => i !== index);
    setPresets(updated);
    localStorage.setItem('pixelator_presets', JSON.stringify(updated));
  }, [presets]);

  const movePreset = useCallback((index: number, direction: 'up' | 'down') => {
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= presets.length) return;
    const updated = [...presets];
    [updated[index], updated[newIndex]] = [updated[newIndex], updated[index]];
    setPresets(updated);
    localStorage.setItem('pixelator_presets', JSON.stringify(updated));
  }, [presets]);

  const sortedPalette = useMemo(() => {
    let currentPalette = getPalette();

    // Use generated palette if available and we're in 'none' mode with K-Means
    if (paletteMode === 'none' && useKmeans && generatedPalette.length > 0) {
      currentPalette = generatedPalette;
    }

    if (colorStats.size === 0) return currentPalette;

    return [...currentPalette].sort((a, b) => {
      const countA = colorStats.get(a)?.count || 0;
      const countB = colorStats.get(b)?.count || 0;

      // Sort by count descending
      if (countA !== countB) {
        return countB - countA;
      }

      // If counts are equal, keep original order (stable sort)
      return 0;
    });
  }, [getPalette, colorStats, generatedPalette, paletteMode, useKmeans]);

  const handleCopyPalette = () => {
    if (sortedPalette.length > 0) {
      navigator.clipboard.writeText(sortedPalette.join(', '));
    }
  };

  // Before/After comparison slider handlers
  // Pointer Events, so the divider can be dragged with a finger too
  const handleCompareMouseDown = useCallback((e: React.PointerEvent) => {
    isDraggingCompare.current = true;
    e.preventDefault();
  }, []);

  const handleCompareMove = useCallback((clientX: number) => {
    if (!compareContainerRef.current) return;
    const rect = compareContainerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const percent = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setComparePosition(percent);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: PointerEvent) => {
      if (!isDraggingCompare.current) return;
      handleCompareMove(e.clientX);
    };
    const handleMouseUp = () => {
      isDraggingCompare.current = false;
    };
    window.addEventListener('pointermove', handleMouseMove);
    window.addEventListener('pointerup', handleMouseUp);
    window.addEventListener('pointercancel', handleMouseUp);
    return () => {
      window.removeEventListener('pointermove', handleMouseMove);
      window.removeEventListener('pointerup', handleMouseUp);
      window.removeEventListener('pointercancel', handleMouseUp);
    };
  }, [handleCompareMove]);

  // Eyedropper: add picked colors to custom palette text field
  const handleEyedropperColors = (colors: string[]) => {
    if (colors.length === 0) return;
    const newColors = colors.join(', ');
    const existing = customPaletteInput.trim();
    if (existing === '') {
      setCustomPaletteInput(newColors);
    } else {
      setCustomPaletteInput(`${existing}, ${newColors}`);
    }
    // Auto-switch to custom if not already
    if (paletteMode !== 'custom' && paletteMode !== 'geopixels+custom') {
      debounceTimeRef.current = 100;
      setPaletteMode('custom');
    }
  };

  // GeoPixels palette: add fetched colors to custom palette text field
  const handleGeoPixelsColors = (colors: string[]) => {
    if (colors.length === 0) return;
    const newColors = colors.join(', ');
    const existing = customPaletteInput.trim();
    if (existing === '') {
      setCustomPaletteInput(newColors);
    } else {
      setCustomPaletteInput(`${existing}, ${newColors}`);
    }
    // Auto-switch to custom if not already
    if (paletteMode !== 'custom' && paletteMode !== 'geopixels+custom') {
      debounceTimeRef.current = 100;
      setPaletteMode('custom');
    }
  };

  // K-Means: Send generated palette colors to Custom text field
  const handleSendKmeansToCustom = () => {
    if (generatedPalette.length === 0) return;
    const newColors = generatedPalette.join(', ');
    const existing = customPaletteInput.trim();
    if (existing === '') {
      setCustomPaletteInput(newColors);
    } else {
      setCustomPaletteInput(`${existing}, ${newColors}`);
    }
    // Switch to Custom mode
    debounceTimeRef.current = 100;
    setPaletteMode('custom');
  };

  return (
    <DraggableModal isOpen={isOpen} title="Pixelator" onClose={onClose} noPadding={true} modalId="modal-pixelator" children={() => (
      <div className={`${isStacked ? 'flex flex-col-reverse' : 'flex'} text-gray-200 h-full w-full overflow-hidden`}>
        {/* Controls */}
        <div className={`${isStacked ? 'border-t max-h-[45vh]' : 'w-72 border-r'} border-gray-700 flex-shrink-0 flex flex-col overflow-hidden`}>
          {/* Scrollable content area */}
          <div className="overflow-y-auto flex-1 p-4 space-y-6 text-gray-200">

            {/* Dimensions */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-gray-400 uppercase">Dimensions</label>
              <div className="space-y-2">
                {/* W × H inputs */}
                <div className="flex gap-2 items-end">
                  <div className="flex-1">
                    <label className="text-xs text-gray-500">W (px)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={displayWidth}
                      onChange={(e) => {
                        setDisplayWidth(e.target.value);
                        const v = Number(e.target.value);
                        if (!isNaN(v) && v > 0) {
                          setTargetWidth(v);
                          if (aspectRatioLocked && originalWidth > 0) {
                            const h = Math.round(v * originalHeight / originalWidth);
                            setTargetHeight(h);
                          }
                        }
                      }}
                      className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="text-xs text-gray-500">H (px)</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={displayHeight}
                      onChange={(e) => {
                        setDisplayHeight(e.target.value);
                        const v = Number(e.target.value);
                        if (!isNaN(v) && v > 0) {
                          setTargetHeight(v);
                          if (aspectRatioLocked && originalHeight > 0) {
                            const w = Math.round(v * originalWidth / originalHeight);
                            setTargetWidth(w);
                          }
                        }
                      }}
                      className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                    />
                  </div>
                  <button
                    onClick={() => setAspectRatioLocked(l => !l)}
                    className={`p-1.5 rounded transition-colors flex-shrink-0 self-end mb-0.5 ${aspectRatioLocked ? 'text-blue-400 hover:text-blue-300' : 'text-gray-600 hover:text-gray-400'}`}
                    title={aspectRatioLocked ? 'Aspect ratio locked — click to unlock' : 'Aspect ratio unlocked — click to lock'}
                    aria-label={aspectRatioLocked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                  >
                    {aspectRatioLocked ? (
                      // Linked chain icon
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>
                      </svg>
                    ) : (
                      // Broken chain icon
                      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 17H7A5 5 0 0 1 7 7h2"/>
                        <path d="M15 7h2a5 5 0 0 1 4 8"/>
                        <line x1="8" y1="12" x2="12" y2="12"/>
                        <line x1="2" y1="2" x2="22" y2="22"/>
                      </svg>
                    )}
                  </button>
                </div>
                {/* Common sizes shortcut + reset */}
                <div className="flex gap-2 items-center">
                  <select
                    className="flex-1 bg-gray-800 border border-gray-600 rounded px-2 py-1 text-xs text-gray-400"
                    onChange={(e) => {
                      if (e.target.value) {
                        debounceTimeRef.current = 100;
                        const h = Number(e.target.value);
                        setTargetHeight(h);
                        if (aspectRatioLocked && originalHeight > 0) {
                          setTargetWidth(Math.round(h * originalWidth / originalHeight));
                        }
                      }
                    }}
                    value={COMMON_HEIGHTS.includes(targetHeight) ? targetHeight : ""}
                  >
                    <option value="" disabled>common sizes (H)</option>
                    {COMMON_HEIGHTS.map(h => (
                      <option key={h} value={h}>{h}px</option>
                    ))}
                  </select>
                  <button
                    onClick={handleHeightReset}
                    className="text-xs px-2 py-1 text-gray-400 hover:text-white bg-gray-700 hover:bg-gray-600 rounded transition-colors whitespace-nowrap flex-shrink-0"
                    title="Reset to original dimensions"
                  >
                    Reset
                  </button>
                </div>

                {resultDimensions && (
                  <div className="text-xs text-gray-400 bg-gray-800 px-2 py-1 rounded whitespace-nowrap">
                    {resultDimensions.width} × {resultDimensions.height} <span className="text-gray-600 mx-1">|</span> {Array.from(colorStats.values()).reduce((sum, s) => sum + s.count, 0).toLocaleString()} px
                  </div>
                )}
              </div>
              <div>
                <label className="text-xs text-gray-500">Resampling</label>
                <select
                  value={resamplingMethod}
                  onChange={(e) => setResamplingMethod(e.target.value as typeof resamplingMethod)}
                  className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                >
                  <option value="nearest">Nearest Neighbor (Sharp)</option>
                  <option value="bilinear">Bilinear (Smooth)</option>
                  <option value="lanczos">Lanczos (High Quality)</option>
                  <option value="pixeloe-nearest">⚠️ PixelOE Nearest (Experimental)</option>
                  <option value="pixeloe-contrast">⚠️ PixelOE Contrast (Experimental)</option>
                  <option value="pixeloe-k-centroid">⚠️ PixelOE K-Centroid (Experimental)</option>
                </select>
                {(resamplingMethod === 'pixeloe-nearest' || resamplingMethod === 'pixeloe-contrast' || resamplingMethod === 'pixeloe-k-centroid') && (
                  <p className="mt-2 text-xs text-yellow-400/80">
                    ⚠️ Configure PixelOE thickness &amp; patch size under <span className="font-semibold">Extra Features → PixelOE Settings</span>.
                  </p>
                )}
              </div>
              <div>
                <label className="text-xs text-gray-500">Color Matching</label>
                <select
                  value={colorMatchAlgorithm}
                  onChange={(e) => { debounceTimeRef.current = 100; setColorMatchAlgorithm(e.target.value); }}
                  className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                  title={COLOR_MATCH_ALGORITHMS.find(a => a.value === colorMatchAlgorithm)?.desc}
                >
                  {COLOR_MATCH_ALGORITHMS.map(a => (
                    <option key={a.value} value={a.value}>{a.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {hasSemiTransparent && (
              <div className="bg-yellow-900/30 border border-yellow-700 rounded p-3 flex gap-3">
                <div className="text-yellow-500 text-xl flex-shrink-0">⚠️</div>
                <div className="text-xs text-yellow-300">
                  <p className="font-semibold mb-1">Semi-transparent pixels detected</p>
                  <p>Apply a transparency mask first for better results</p>
                </div>
              </div>
            )}

            {/* Palette */}
            <div className="space-y-2">
              <button
                onClick={() => setIsPaletteOpen(o => !o)}
                className="flex items-center justify-between w-full text-xs font-semibold text-gray-400 hover:text-gray-300 uppercase"
              >
                <span>Palette</span>
                <span>{isPaletteOpen ? '▼' : '▶'}</span>
              </button>

              {isPaletteOpen && (
              <div className="space-y-2">
              <div className="flex flex-col space-y-1">
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="radio"
                    name="palette"
                    checked={paletteMode === 'preset'}
                    onChange={() => { debounceTimeRef.current = 100; setPaletteMode('preset'); }}
                  />
                  <span className="text-sm">Presets</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="radio"
                    name="palette"
                    checked={paletteMode === 'custom'}
                    onChange={() => { debounceTimeRef.current = 100; setPaletteMode('custom'); }}
                  />
                  <span className="text-sm">Custom</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="radio"
                    name="palette"
                    checked={paletteMode === 'none'}
                    onChange={() => { debounceTimeRef.current = 100; setPaletteMode('none'); }}
                  />
                  <span className="text-sm">No Recoloring (Resize Only)</span>
                </label>
              </div>

              {paletteMode === 'preset' && (
                <div className="space-y-1">
                  <select
                    value={selectedPreset}
                    onChange={(e) => { setSelectedPreset(e.target.value); debounceTimeRef.current = 100; }}
                    className="w-full px-2 py-1.5 bg-gray-800 border border-gray-600 rounded text-xs text-green-300 cursor-pointer"
                  >
                    {PRESET_PALETTES.map(p => (
                      <option key={p.label} value={p.label}>{p.label} ({p.palette.length} colors)</option>
                    ))}
                  </select>
                </div>
              )}

              {paletteMode === 'custom' && (
                <div className="space-y-2">
                  <textarea
                    value={customPaletteInput}
                    onChange={(e) => setCustomPaletteInput(e.target.value)}
                    placeholder="#FFFFFF, #000000 or 16777215, 0"
                    className="w-full h-24 bg-gray-800 border border-gray-600 rounded p-2 text-xs font-mono"
                  />
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeGeopixelsBase}
                      onChange={(e) => { setIncludeGeopixelsBase(e.target.checked); debounceTimeRef.current = 100; }}
                      className="rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-blue-500 focus:ring-offset-gray-800"
                    />
                    <span className="text-xs text-gray-400">Include Geopixels Base Colors</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsEyedropperOpen(true)}
                      className="flex-1 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-red-300 text-xs font-medium rounded transition-colors"
                    >
                      Eyedropper
                    </button>
                    <button
                      onClick={() => setIsGeoPixelsPaletteOpen(true)}
                      className="flex-1 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-blue-300 text-xs font-medium rounded transition-colors"
                      title="Fetch your owned colors from GeoPixels"
                    >
                      My Colors
                    </button>
                    <div className="group relative">
                      <span className="cursor-help text-xs text-blue-400">?</span>
                      <div className="absolute bottom-full right-0 mb-2 w-52 p-2 bg-gray-900 border border-gray-600 rounded shadow-xl text-xs text-gray-300 hidden group-hover:block z-50">
                        Select colors to use from template image
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsGradientPickerOpen(true)}
                      className="flex-1 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-purple-300 text-xs font-medium rounded transition-colors"
                      title="Drag across the image to capture gradient colors"
                    >
                      Gradients
                    </button>
                    <button
                      onClick={() => setIsGroupNoiseOpen(true)}
                      className="flex-1 px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-yellow-300 text-xs font-medium rounded transition-colors"
                      title="Detect and merge colors that are too similar (triggers Group Noise on GeoPixels)"
                    >
                      Group Noise
                    </button>
                    <div className="invisible">
                      <span className="cursor-help text-xs text-blue-400">?</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Palette Visualization */}
              <div className="border-t border-gray-700 pt-2">
                <div className="flex items-center justify-between mb-2">
                  <button
                    onClick={() => setIsPaletteVisualizationOpen(!isPaletteVisualizationOpen)}
                    className="flex items-center text-xs text-gray-400 hover:text-gray-300"
                  >
                    <span>Palette Preview</span>
                    <span className="ml-1">{isPaletteVisualizationOpen ? '▼' : '▶'}</span>
                  </button>
                  <button
                    onClick={handleCopyPalette}
                    className="text-gray-400 hover:text-white p-1 rounded hover:bg-gray-700"
                    title="Copy palette to clipboard"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m2 4h3a2 2 0 012 2v3m-3-3V5a2 2 0 012-2h3.071a2 2 0 011.414.586l1.414 1.414A2 2 0 0118 6.414V9m-3-3h3" />
                    </svg>
                  </button>
                </div>

                {isPaletteVisualizationOpen && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-0 bg-gray-900 p-1 rounded border border-gray-700">
                      {sortedPalette.length > 0 ? (
                        sortedPalette.map((color, idx) => (
                          <div
                            key={idx}
                            className="w-4 h-4 cursor-crosshair hover:z-10 hover:scale-125 transition-transform duration-75 border border-transparent hover:border-white"
                            style={{ backgroundColor: color }}
                            onMouseEnter={(e) => {
                              setHoveredColor(color);
                              setHighlightColor(color);
                              setHoverPos({ x: e.clientX, y: e.clientY });
                            }}
                            onMouseLeave={() => {
                              setHoveredColor(null);
                              setHighlightColor(null);
                              setHoverPos(null);
                            }}
                            onMouseMove={(e) => {
                              setHoverPos({ x: e.clientX, y: e.clientY });
                            }}
                            onClick={(e) => handleSwatchContextMenu(e, color)}
                          />
                        ))
                      ) : (
                        <div className="text-xs text-gray-500 p-2">No palette selected</div>
                      )}
                    </div>

                    {/* Active color count + Prune */}
                    {activeColorCount.total > 0 && colorStats.size > 0 && (
                      <div className="space-y-1">
                        <div className="text-xs text-gray-500">
                          {activeColorCount.active} / {activeColorCount.total} colors used
                        </div>
                        {colorStats.size > 0 && (
                          <button
                            onClick={handlePruneColors}
                            className="w-full px-2 py-1 bg-red-900/50 hover:bg-red-800/60 text-red-300 text-xs rounded border border-red-700/50 transition-colors"
                            title="Remove all palette colors that have zero pixels in the current preview"
                          >
                            Prune Unused Colors
                          </button>
                        )}
                      </div>
                    )}

                    {/* Context Menu */}
                    {contextMenu && (
                      <div
                        style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, zIndex: 9999 }}
                        className="bg-gray-800 border border-gray-600 rounded shadow-xl py-1 min-w-[160px]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-gray-700">
                          <div className="w-3 h-3 border border-gray-500 rounded-sm" style={{ backgroundColor: contextMenu.color }} />
                          <span className="text-xs font-mono text-gray-300">{contextMenu.color}</span>
                        </div>
                        {contextMenu.editing ? (
                          <div className="px-3 py-2 space-y-2">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="color"
                                value={(contextMenu.editValue && /^#[0-9A-Fa-f]{6}$/i.test(contextMenu.editValue)) ? contextMenu.editValue : contextMenu.color}
                                onChange={(e) => setContextMenu(prev => prev ? { ...prev, editValue: e.target.value.toUpperCase() } : null)}
                                className="w-6 h-6 p-0 border border-gray-600 rounded cursor-pointer bg-transparent"
                              />
                              <input
                                type="text"
                                autoFocus
                                value={contextMenu.editValue ?? contextMenu.color}
                                onChange={(e) => setContextMenu(prev => prev ? { ...prev, editValue: e.target.value.toUpperCase() } : null)}
                                onKeyDown={(e) => { if (e.key === 'Enter') handleReplaceColor(contextMenu.color, contextMenu.editValue ?? contextMenu.color); if (e.key === 'Escape') setContextMenu(null); }}
                                placeholder="#FF00FF"
                                className="flex-1 min-w-0 bg-gray-900 border border-gray-600 rounded px-1.5 py-0.5 text-xs font-mono text-gray-200 focus:border-blue-500 focus:outline-none"
                              />
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                className="flex-1 px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded transition-colors"
                                onClick={() => handleReplaceColor(contextMenu.color, contextMenu.editValue ?? contextMenu.color)}
                              >
                                Apply
                              </button>
                              <button
                                className="flex-1 px-2 py-1 bg-gray-700 hover:bg-gray-600 text-gray-300 text-xs rounded transition-colors"
                                onClick={() => setContextMenu(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <button
                              className="w-full text-left px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700 hover:text-white"
                              onClick={() => { navigator.clipboard.writeText(contextMenu.color); setContextMenu(null); }}
                            >
                              Copy Hex
                            </button>
                            <button
                              className="w-full text-left px-3 py-1.5 text-xs text-gray-300 hover:bg-gray-700 hover:text-white"
                              onClick={() => setContextMenu(prev => prev ? { ...prev, editing: true, editValue: prev.color } : null)}
                            >
                              Edit Color
                            </button>
                            <button
                              className="w-full text-left px-3 py-1.5 text-xs text-red-400 hover:bg-gray-700 hover:text-red-300"
                              onClick={() => handleRemoveColor(contextMenu.color)}
                            >
                              Remove Color
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* Hover Tooltip */}
                    {hoveredColor && hoverPos && (
                      <div
                        style={{
                          position: 'fixed',
                          left: hoverPos.x + 15,
                          top: hoverPos.y + 15,
                          zIndex: 9999,
                          pointerEvents: 'none'
                        }}
                        className="bg-gray-900 border border-gray-600 rounded p-2 shadow-xl text-xs min-w-[120px]"
                      >
                        <div className="flex items-center gap-2 mb-1 pb-1 border-b border-gray-700">
                          <div
                            className="w-3 h-3 border border-gray-500"
                            style={{ backgroundColor: hoveredColor }}
                          />
                          <span className="font-mono font-bold text-white">{hoveredColor}</span>
                        </div>
                        {colorStats.has(hoveredColor) ? (
                          <div className="text-gray-300 space-y-0.5">
                            <div className="flex justify-between gap-4">
                              <span>Count:</span>
                              <span className="text-white font-mono">{colorStats.get(hoveredColor)?.count.toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between gap-4">
                              <span>Usage:</span>
                              <span className="text-white font-mono">{colorStats.get(hoveredColor)?.percent.toFixed(2)}%</span>
                            </div>
                          </div>
                        ) : (
                          <div className="text-gray-500 italic">Not used in preview</div>
                        )}
                      </div>
                    )}

                    {/* Filter trivial colors — available for all palette modes except 'none' */}
                    {paletteMode !== 'none' && (
                      <div className="space-y-2 border-t border-gray-700 pt-2 pb-0">
                        <div className="flex items-center gap-2">
                          <label className="flex items-center space-x-2 cursor-pointer flex-shrink-0">
                            <input 
                              type="checkbox" 
                              checked={filterTrivialColors}
                              onChange={(e) => setFilterTrivialColors(e.target.checked)}
                              className="rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-blue-500 focus:ring-offset-gray-800"
                              title={trivialThresholdMode === 'percent'
                                ? `Ignore colors below ${trivialThreshold}% usage during processing`
                                : `Ignore colors with fewer than ${trivialThreshold} pixels during processing`}
                            />
                            <span className="text-xs text-gray-400">Filter trivial colors</span>
                          </label>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-xs text-gray-500">&lt;</span>
                          <div className="flex items-center">
                            <input
                              type="text"
                              value={displayTrivialThreshold}
                              onChange={(e) => {
                                setDisplayTrivialThreshold(e.target.value);
                                const val = parseFloat(e.target.value);
                                if (trivialThresholdMode === 'percent') {
                                  if (!isNaN(val) && val > 0 && val <= 100) {
                                    setTrivialThreshold(val);
                                  }
                                } else {
                                  if (!isNaN(val) && val > 0 && Number.isFinite(val)) {
                                    setTrivialThreshold(val);
                                  }
                                }
                              }}
                              onBlur={() => {
                                const val = parseFloat(displayTrivialThreshold);
                                if (trivialThresholdMode === 'percent') {
                                  if (isNaN(val) || val <= 0) {
                                    setTrivialThreshold(0.1);
                                    setDisplayTrivialThreshold('0.1');
                                  } else {
                                    setDisplayTrivialThreshold(String(val));
                                  }
                                } else {
                                  if (isNaN(val) || val <= 0) {
                                    setTrivialThreshold(1);
                                    setDisplayTrivialThreshold('1');
                                  } else {
                                    const rounded = Math.round(val);
                                    setTrivialThreshold(rounded);
                                    setDisplayTrivialThreshold(String(rounded));
                                  }
                                }
                              }}
                              className="w-14 bg-gray-800 border border-gray-600 rounded-l px-1.5 py-0.5 text-xs text-center font-mono"
                              title={trivialThresholdMode === 'percent'
                                ? 'Threshold percentage for trivial color filtering'
                                : 'Minimum pixel count for a color to be kept'}
                            />
                            <div className="flex flex-col">
                              <button
                                onClick={() => {
                                  const step = trivialThresholdMode === 'percent' ? 0.01 : 1;
                                  const max = trivialThresholdMode === 'percent' ? 100 : 999999;
                                  const next = Math.min(max, trivialThresholdMode === 'percent'
                                    ? Math.round((trivialThreshold + step) * 100) / 100
                                    : trivialThreshold + step);
                                  setTrivialThreshold(next);
                                  setDisplayTrivialThreshold(String(next));
                                }}
                                className="bg-gray-700 hover:bg-gray-600 border border-gray-600 border-l-0 rounded-tr px-1 leading-none text-[9px] text-gray-300 h-[11px] flex items-center"
                                title={trivialThresholdMode === 'percent' ? 'Increase by 0.01%' : 'Increase by 1 pixel'}
                              >▲</button>
                              <button
                                onClick={() => {
                                  const step = trivialThresholdMode === 'percent' ? 0.01 : 1;
                                  const min = trivialThresholdMode === 'percent' ? 0.01 : 1;
                                  const next = Math.max(min, trivialThresholdMode === 'percent'
                                    ? Math.round((trivialThreshold - step) * 100) / 100
                                    : trivialThreshold - step);
                                  setTrivialThreshold(next);
                                  setDisplayTrivialThreshold(String(next));
                                }}
                                className="bg-gray-700 hover:bg-gray-600 border border-gray-600 border-l-0 border-t-0 rounded-br px-1 leading-none text-[9px] text-gray-300 h-[11px] flex items-center"
                                title={trivialThresholdMode === 'percent' ? 'Decrease by 0.01%' : 'Decrease by 1 pixel'}
                              >▼</button>
                            </div>
                          </div>
                          <select
                            value={trivialThresholdMode}
                            onChange={(e) => {
                              const newMode = e.target.value as 'percent' | 'pixels';
                              setTrivialThresholdMode(newMode);
                              if (newMode === 'percent') {
                                setTrivialThreshold(0.1);
                                setDisplayTrivialThreshold('0.1');
                              } else {
                                setTrivialThreshold(1);
                                setDisplayTrivialThreshold('1');
                              }
                            }}
                            className="bg-gray-800 border border-gray-600 rounded px-1 py-0.5 text-xs text-gray-400"
                            title="Choose threshold unit"
                          >
                            <option value="percent">%</option>
                            <option value="pixels">px</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Suggest Colors moved below Palette Preview */}
                  </div>
                )}
              </div>

              {/* Suggest Colors — always visible for custom palette mode */}
              {paletteMode === 'custom' && (
                <div className="space-y-2 border-t border-gray-700 pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      className="text-xs font-semibold text-gray-400 uppercase whitespace-nowrap cursor-help"
                      title="Analyzes the image to find dominant colors missing from your palette"
                    >Suggest Colors</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="1"
                        max="32"
                        value={suggestCount}
                        onChange={(e) => setSuggestCount(Math.max(1, Math.min(32, Number(e.target.value))))}
                        className="w-12 bg-gray-800 border border-gray-600 rounded px-1 py-0.5 text-xs text-center"
                        title="Number of colors to suggest"
                      />
                      <button
                        onClick={handleSuggestColors}
                        disabled={isSuggesting}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs rounded transition-colors"
                      >
                        {isSuggesting ? '...' : 'Go'}
                      </button>
                    </div>
                  </div>
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferDistinctColors}
                      onChange={(e) => setPreferDistinctColors(e.target.checked)}
                      className="rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-blue-500 focus:ring-offset-gray-800"
                      title="Prioritize colors that are distinct from each other"
                    />
                    <span className="text-xs text-gray-400">Prefer distinct color suggestions</span>
                  </label>

                  {suggestedColors.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1 bg-gray-900 p-2 rounded border border-gray-700">
                        {suggestedColors.map((color, idx) => (
                          <div
                            key={idx}
                            className="w-8 h-8 rounded border border-gray-500 cursor-pointer hover:border-white"
                            style={{ backgroundColor: color }}
                            title={`${color} - Click to copy`}
                            onClick={() => { navigator.clipboard.writeText(color); }}
                          />
                        ))}
                      </div>
                      <button
                        onClick={handleAddSuggestedToCustom}
                        className="w-full px-2 py-1 bg-gray-700 hover:bg-gray-600 text-white text-xs rounded transition-colors"
                      >
                        Add to Custom Palette
                      </button>
                    </div>
                  )}

                </div>
              )}

              {/* K-Means Clustering — only shown when No Coloring selected */}
              {paletteMode === 'none' && (
                <div className="space-y-2 border-t border-gray-700 pt-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useKmeans}
                      onChange={(e) => setUseKmeans(e.target.checked)}
                    />
                    <span>K-Means Color Reduction</span>
                  </label>
                  {useKmeans && (
                    <div className="pl-5 space-y-1">
                      <label className="text-xs text-gray-500">Number of Colors</label>
                      <input
                        type="number"
                        min="2"
                        max="256"
                        value={kmeansColors}
                        onChange={(e) => setKmeansColors(Number(e.target.value))}
                        className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                      />
                      <p className="text-xs text-gray-500">Reduces image to N dominant colors before applying palette/dithering.</p>
                      {generatedPalette.length > 0 && (
                        <button
                          onClick={handleSendKmeansToCustom}
                          className="w-full mt-2 px-3 py-1.5 bg-teal-700 hover:bg-teal-600 text-white text-xs font-medium rounded transition-colors"
                        >
                          Send Colors to Custom Palette
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Color Sampling Mask */}
              {(paletteMode === 'none' || paletteMode === 'custom') && (
                <div className="space-y-2 border-t border-gray-700 pt-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-gray-400 uppercase cursor-pointer">
                    <input
                      type="checkbox"
                      checked={samplingMaskEnabled}
                      onChange={(e) => setSamplingMaskEnabled(e.target.checked)}
                    />
                    <span>Apply Sampling Mask</span>
                  </label>
                  {samplingMaskEnabled && (
                    <div className="pl-5 space-y-2">
                      <button
                        onClick={() => setIsSamplingMaskModalOpen(true)}
                        className="w-full px-3 py-1.5 bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-medium rounded transition-colors"
                      >
                        Configure Mask...
                      </button>
                      {samplingMask && (
                        <div className="text-xs text-gray-500 bg-gray-800 rounded px-2 py-1">
                          Mask active — {samplingMask.reduce((s, v) => s + (v > 0 ? 1 : 0), 0).toLocaleString()} px selected
                        </div>
                      )}
                      <p className="text-xs text-gray-500">
                        {paletteMode === 'none'
                          ? 'K-Means will only sample colors from the masked region.'
                          : 'Color suggestions will only sample from the masked region.'}
                      </p>
                    </div>
                  )}
                </div>
              )}
              </div>
              )}
            </div>

            {/* Extra Features */}
            <div className="space-y-2 border-t border-gray-700 pt-2">
              <button
                onClick={() => setIsExtraFeaturesOpen(!isExtraFeaturesOpen)}
                className="flex items-center justify-between w-full text-xs font-semibold text-gray-400 hover:text-gray-300 uppercase"
              >
                <span>Extra Features</span>
                <span>{isExtraFeaturesOpen ? '▼' : '▶'}</span>
              </button>

              {isExtraFeaturesOpen && (
                <div className="space-y-4 pt-1">

                  {/* ── Dithering ── */}
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-gray-400 uppercase block">Dithering</label>
                    <select
                      value={ditherMethod}
                      onChange={(e) => { debounceTimeRef.current = 100; setDitherMethod(e.target.value); }}
                      className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm"
                    >
                      {DITHER_ALGORITHMS.map(algo => (
                        <option key={algo.value} value={algo.value}>{algo.label}</option>
                      ))}
                    </select>
                    {ditherMethod !== 'none' && (
                      <div>
                        <div className="flex justify-between text-xs text-gray-500">
                          <span>Strength</span>
                          <span>{ditherStrength}%</span>
                        </div>
                        <input type="range" min="0" max="100" value={ditherStrength} onChange={(e) => setDitherStrength(Number(e.target.value))} className="w-full" />
                      </div>
                    )}
                    {['floyd-steinberg','burkes','stucki','sierra-2','sierra-lite','atkinson','jarvis','shiau-fan'].includes(ditherMethod) && (
                      <div className="flex gap-3">
                        <label className="flex items-center gap-1 text-xs text-gray-400 cursor-pointer" title="Reverse scan direction on every other row. Reduces directional worm artifacts.">
                          <input type="checkbox" checked={serpentineDither} onChange={(e) => { debounceTimeRef.current = 100; setSerpentineDither(e.target.checked); }} />
                          Serpentine
                        </label>
                        <label className="flex items-center gap-1 text-xs text-gray-400 cursor-pointer" title="Diffuse error in linear-light space. Better gradients on bright/dark transitions.">
                          <input type="checkbox" checked={gammaCorrectDither} onChange={(e) => { debounceTimeRef.current = 100; setGammaCorrectDither(e.target.checked); }} />
                          Gamma-correct
                        </label>
                      </div>
                    )}
                  </div>

                  {/* ── Pre-processing ── */}
                  <div className="space-y-2 border-t border-gray-700 pt-3">
                    <label className="text-xs font-semibold text-gray-400 uppercase block">Pre-processing</label>

                    {/* Sharpening */}
                    <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={preprocessSharpening} onChange={(e) => { debounceTimeRef.current = 100; setPreprocessSharpening(e.target.checked); }} />
                      Sharpen
                    </label>
                    {preprocessSharpening && (
                      <div className="pl-5 space-y-1">
                        <div className="flex justify-between text-xs text-gray-500"><span>Strength</span><span>{preprocessSharpeningStrength}</span></div>
                        <input type="range" min="1" max="300" value={preprocessSharpeningStrength} onChange={(e) => { debounceTimeRef.current = 100; setPreprocessSharpeningStrength(Number(e.target.value)); }} className="w-full" />
                        <p className="text-xs text-gray-500">Unsharp mask applied before downscaling. Preserves hair strands, eye detail, and fine linework.</p>
                      </div>
                    )}

                    {/* Bilateral */}
                    <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={preprocessBilateral} onChange={(e) => { debounceTimeRef.current = 100; setPreprocessBilateral(e.target.checked); }} />
                      Bilateral Filter
                    </label>
                    {preprocessBilateral && (
                      <div className="pl-5 space-y-1">
                        <div className="flex justify-between text-xs text-gray-500"><span>Intensity</span><span>{preprocessBilateralStrength}%</span></div>
                        <input type="range" min="1" max="100" value={preprocessBilateralStrength} onChange={(e) => { debounceTimeRef.current = 100; setPreprocessBilateralStrength(Number(e.target.value)); }} className="w-full" />
                        <p className="text-xs text-gray-500">Smooths flat color areas while keeping hard edges. Good for reducing photo noise before pixelation.</p>
                      </div>
                    )}

                    {/* Edge Detect */}
                    <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={preprocessEdgeDetect} onChange={(e) => { debounceTimeRef.current = 100; setPreprocessEdgeDetect(e.target.checked); }} />
                      Edge Detect Overlay
                    </label>
                    {preprocessEdgeDetect && (
                      <div className="pl-5 space-y-2">
                        <p className="text-xs text-gray-500">Overlays detected edges as dark lines. Helps outlines survive downscaling.</p>
                        <div>
                          <div className="flex justify-between text-xs text-gray-500"><span>Strength</span><span>{edgeDetectBlur === 0 ? 'off' : `${edgeDetectBlur}/10`}</span></div>
                          <input type="range" min="0" max="10" value={edgeDetectBlur} onChange={(e) => { debounceTimeRef.current = 100; setEdgeDetectBlur(Number(e.target.value)); }} className="w-full" />
                          <p className="text-xs text-gray-600">0 = no effect. Slide right to increase overlay intensity.</p>
                        </div>
                        <div>
                          <label className="text-xs text-gray-500">Algorithm</label>
                          <select value={edgeDetectAlgorithm} onChange={(e) => { debounceTimeRef.current = 100; setEdgeDetectAlgorithm(e.target.value as typeof edgeDetectAlgorithm); }} className="w-full bg-gray-800 border border-gray-600 rounded px-2 py-1 text-sm">
                            <option value="sobel">Sobel (General Purpose)</option>
                            <option value="scharr">Scharr (Bold Edges)</option>
                            <option value="laplacian">Laplacian (Thin Lines)</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Tone & Color */}
                    <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={bcsEnabled} onChange={(e) => setBcsEnabled(e.target.checked)} />
                      Tone &amp; Color
                    </label>
                    {bcsEnabled && (
                      <div className="pl-5 space-y-3">
                        <div>
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>Brightness</span>
                            <div className="flex items-center gap-1">
                              <span>{brightness}</span>
                              <button onClick={() => setBrightness(0)} disabled={brightness === 0} className="text-gray-500 hover:text-white disabled:opacity-0 transition-opacity">↺</button>
                            </div>
                          </div>
                          <input type="range" min="-100" max="100" value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} className="w-full" />
                        </div>
                        <div>
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>Contrast</span>
                            <div className="flex items-center gap-1">
                              <span>{contrast}</span>
                              <button onClick={() => setContrast(0)} disabled={contrast === 0} className="text-gray-500 hover:text-white disabled:opacity-0 transition-opacity">↺</button>
                            </div>
                          </div>
                          <input type="range" min="-100" max="100" value={contrast} onChange={(e) => setContrast(Number(e.target.value))} className="w-full" />
                        </div>
                        <div>
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>Saturation</span>
                            <div className="flex items-center gap-1">
                              <span>{saturation}</span>
                              <button onClick={() => setSaturation(0)} disabled={saturation === 0} className="text-gray-500 hover:text-white disabled:opacity-0 transition-opacity">↺</button>
                            </div>
                          </div>
                          <input type="range" min="-100" max="100" value={saturation} onChange={(e) => setSaturation(Number(e.target.value))} className="w-full" />
                        </div>
                        <div>
                          <div className="flex justify-between text-xs text-gray-500">
                            <span title="Selectively boosts dull/desaturated colors more than already-vivid ones. Better than flat saturation for anime.">Vibrance</span>
                            <div className="flex items-center gap-1">
                              <span>{vibrance}</span>
                              <button onClick={() => setVibrance(0)} disabled={vibrance === 0} className="text-gray-500 hover:text-white disabled:opacity-0 transition-opacity">↺</button>
                            </div>
                          </div>
                          <input type="range" min="-100" max="100" value={vibrance} onChange={(e) => setVibrance(Number(e.target.value))} className="w-full" />
                        </div>
                        <div>
                          <div className="flex justify-between text-xs text-gray-500">
                            <span>Preserve Detail</span>
                            <div className="flex items-center gap-1">
                              <span>ΔE≤{preserveDetailThreshold.toFixed(1)}</span>
                              <button onClick={() => setPreserveDetailThreshold(0)} disabled={preserveDetailThreshold === 0} className="text-gray-500 hover:text-white disabled:opacity-0 transition-opacity">↺</button>
                            </div>
                          </div>
                          <input type="range" min="0" max="5" step="0.1" value={preserveDetailThreshold} onChange={(e) => { debounceTimeRef.current = 100; setPreserveDetailThreshold(Number(e.target.value)); }} className="w-full" />
                          <p className="text-xs text-gray-500 mt-1">Pixels within this ΔE threshold keep their original color. Higher = more detail preserved.</p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ── PixelOE settings ── */}
                  <div className="space-y-2 border-t border-gray-700 pt-3">
                    <label className="text-xs font-semibold text-gray-400 uppercase block">PixelOE Settings</label>
                    <p className="text-xs text-gray-500">Only active when a PixelOE resampling method is selected.</p>
                    {['pixeloe-nearest','pixeloe-contrast','pixeloe-k-centroid'].includes(resamplingMethod) && (
                      <div className="space-y-2">
                        <div>
                          <div className="flex justify-between text-xs text-gray-400"><span>Outline Thickness</span><span>{pixeloeThickness}</span></div>
                          <input type="range" min="1" max="4" value={pixeloeThickness} onChange={(e) => setPixeloeThickness(Number(e.target.value))} className="w-full" />
                        </div>
                        <div>
                          <div className="flex justify-between text-xs text-gray-400"><span>Patch Size</span><span>{pixeloePatchSize}px</span></div>
                          <input type="range" min="1" max="32" step="1" value={pixeloePatchSize} onChange={(e) => setPixeloePatchSize(Number(e.target.value))} className="w-full" />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* ── Post-processing ── */}
                  {paletteMode !== 'none' && (
                    <div className="space-y-2 border-t border-gray-700 pt-3">
                      <label className="text-xs font-semibold text-gray-400 uppercase block">Post-processing</label>

                      {/* Outline Color Consistency */}
                      <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer" title="Detect dark edge pixels and unify them to the most-dominant palette colors that appear on those edges.">
                        <input type="checkbox" checked={outlineConsistency} onChange={(e) => { debounceTimeRef.current = 100; setOutlineConsistency(e.target.checked); }} />
                        Outline Color Consistency
                      </label>
                      {outlineConsistency && (
                        <div className="pl-5 space-y-1">
                          <div className="flex justify-between text-xs text-gray-500"><span>Max outline colors</span><span>{outlineColors}</span></div>
                          <input type="range" min="1" max="8" step="1" value={outlineColors} onChange={(e) => { debounceTimeRef.current = 100; setOutlineColors(Number(e.target.value)); }} className="w-full" />
                          <p className="text-xs text-gray-500">1 = one unified contour color. Increase for shaded outlines.</p>
                        </div>
                      )}

                      {/* Cluster Cleanup */}
                      <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer" title="Finds connected same-color regions smaller than N pixels and repaints them with the dominant neighbor color. Removes dither speckles in flat regions.">
                        <input type="checkbox" checked={clusterCleanup} onChange={(e) => { debounceTimeRef.current = 100; setClusterCleanup(e.target.checked); }} />
                        Cluster Cleanup
                      </label>
                      {clusterCleanup && (
                        <div className="pl-5 space-y-1">
                          <div className="flex justify-between text-xs text-gray-500"><span>Min region size</span><span>{clusterMinSize}px</span></div>
                          <input type="range" min="2" max="32" step="1" value={clusterMinSize} onChange={(e) => { debounceTimeRef.current = 100; setClusterMinSize(Number(e.target.value)); }} className="w-full" />
                          <p className="text-xs text-gray-500">Regions with fewer than this many pixels are absorbed into their dominant neighbor. Higher = cleaner but may erase intentional fine detail.</p>
                        </div>
                      )}
                    </div>
                  )}

                </div>
              )}
            </div>
          </div>

          {!autoUpdate && (
            <div className="p-4 border-t border-gray-700 bg-gray-800/30 flex-shrink-0">
              <button
                onClick={processImage}
                className="w-full bg-green-600 hover:bg-green-500 text-white py-2 rounded font-semibold transition-colors flex items-center justify-center gap-2"
              >
                <span>▶</span>
                <span>Execute</span>
              </button>
            </div>
          )}

        </div>

        {/* Right: Preview */}
        <div className="flex-1 bg-gray-900 relative overflow-hidden flex flex-col">
          {/* Zoom Controls */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 bg-gray-800/50 border-b border-gray-700 shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-xs text-gray-400">Preview</span>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoUpdate}
                  onChange={(e) => setAutoUpdate(e.target.checked)}
                  className="rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-blue-500 focus:ring-offset-gray-800"
                />
                <span className="text-xs text-gray-400 select-none">Auto-update</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer" title="Always fit preview to screen">
                <input
                  type="checkbox"
                  checked={pinFitToScreen}
                  onChange={(e) => setPinFitToScreen(e.target.checked)}
                  className="rounded border-gray-600 bg-gray-700 text-blue-600 focus:ring-blue-500 focus:ring-offset-gray-800"
                />
                <span className="text-xs text-gray-400 select-none">Pin Fit</span>
              </label>
              {/* Before/After quick buttons */}
              <div className="flex items-center gap-1 ml-2 border-l border-gray-700 pl-2">
                <button
                  onClick={() => setComparePosition(0)}
                  className="bg-gray-700 px-1.5 py-0.5 rounded hover:bg-gray-600 text-xs text-gray-300"
                  title="Show original (before)"
                >
                  ◀ Before
                </button>
                <button
                  onClick={() => setComparePosition(100)}
                  className="bg-gray-700 px-1.5 py-0.5 rounded hover:bg-gray-600 text-xs text-gray-300"
                  title="Show pixelated (after)"
                >
                  After ▶
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
              <button onClick={handleZoomOut} className="bg-gray-700 p-1 rounded hover:bg-gray-600 text-sm font-bold" title="Zoom out">−</button>
              <span className="bg-gray-700 px-2 py-1 rounded text-sm font-mono min-w-[50px] text-center">{Math.round(zoom * 100)}%</span>
              <button onClick={handleZoomIn} className="bg-gray-700 p-1 rounded hover:bg-gray-600 text-sm font-bold" title="Zoom in">+</button>
              <button onClick={handleFitToScreen} className="bg-gray-700 px-2 py-1 rounded hover:bg-gray-600 text-xs" title="Fit to screen">Fit</button>
              <button onClick={handleZoomReset} className="bg-gray-700 px-2 py-1 rounded hover:bg-gray-600 text-xs" title="Reset zoom">Reset</button>
              <button onClick={handleResetSettings} className="bg-gray-700 px-2 py-1 rounded hover:bg-gray-600 text-xs text-yellow-400" title="Reset all pixelator settings to defaults">⟳ Settings</button>
              <button onClick={() => setIsPresetsModalOpen(true)} className="bg-gray-700 px-2 py-1 rounded hover:bg-gray-600 text-xs text-blue-400" title="Save/load pixelation profiles">Profiles...</button>
            </div>
          </div>

          {isProcessing && (
            <div className="relative z-20 pointer-events-none">
              <div className="absolute top-2 right-4 bg-gray-900/90 border border-gray-700 text-gray-200 text-xs px-3 py-1.5 rounded shadow-lg flex items-center gap-2 whitespace-nowrap">
                <div className="w-2 h-2 bg-blue-500 rounded-full animate-pulse"></div>
                Generating...
              </div>
            </div>
          )}

          <div
            ref={previewContainerRef}
            className="relative flex-1 overflow-auto bg-gray-900"
            onMouseDown={handlePreviewMouseDown}
            onAuxClick={(e) => { if (e.button === 1) e.preventDefault(); }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {previewImage ? (
              <div
                style={{
                  display: 'inline-block',
                  padding: '20px',
                }}
              >
                {/* Before/After comparison container */}
                <div
                  ref={compareContainerRef}
                  className="relative select-none"
                  style={{
                    width: imageDimensions ? `${imageDimensions.width * zoom}px` : 'auto',
                    height: imageDimensions ? `${imageDimensions.height * zoom}px` : 'auto',
                    cursor: isDraggingCompare.current ? 'ew-resize' : undefined,
                  }}
                  onPointerDown={(e) => {
                    // Allow click-to-position on the container (a finger drag here still scrolls the preview)
                    if (e.target === compareContainerRef.current || (e.target as HTMLElement).closest('[data-compare-area]')) {
                      isDraggingCompare.current = true;
                      handleCompareMove(e.clientX);
                    }
                  }}
                >
                  {/* Original image (behind, clipped to right side only) */}
                  {comparePosition < 100 && (
                    <img
                      ref={originalImgRef}
                      src={layer.imageData}
                      alt="Original"
                      draggable={false}
                      data-compare-area
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: '100%',
                        objectFit: 'fill',
                        imageRendering: 'pixelated',
                        pointerEvents: 'none',
                        clipPath: `polygon(${comparePosition}% 0, 100% 0, 100% 100%, ${comparePosition}% 100%)`,
                      }}
                    />
                  )}
                  {/* Pixelated image (on top, clipped) */}
                  <img
                    ref={imgRef}
                    src={previewImage}
                    alt="Preview"
                    draggable={false}
                    onLoad={handleImageLoad}
                    data-compare-area
                    style={{
                      position: 'relative',
                      width: '100%',
                      height: '100%',
                      maxWidth: 'none',
                      imageRendering: 'pixelated',
                      clipPath: `polygon(0 0, ${comparePosition}% 0, ${comparePosition}% 100%, 0 100%)`,
                      pointerEvents: 'none',
                    }}
                  />
                  {/* Color highlight overlay */}
                  <canvas
                    ref={highlightCanvasRef}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: '100%',
                      imageRendering: 'pixelated',
                      pointerEvents: 'none',
                      clipPath: `polygon(0 0, ${comparePosition}% 0, ${comparePosition}% 100%, 0 100%)`,
                      opacity: highlightColor ? 1 : 0,
                      transition: 'opacity 100ms',
                    }}
                  />
                  {/* Slider divider line */}
                  {comparePosition > 0 && comparePosition < 100 && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: `${comparePosition}%`,
                        transform: 'translateX(-50%)',
                        width: '2px',
                        height: '100%',
                        background: 'white',
                        boxShadow: '0 0 4px rgba(0,0,0,0.7)',
                        cursor: 'ew-resize',
                        zIndex: 10,
                        touchAction: 'none',
                      }}
                      onPointerDown={handleCompareMouseDown}
                    >
                      {/* Slider handle */}
                      <div
                        style={{
                          position: 'absolute',
                          top: '50%',
                          left: '50%',
                          transform: 'translate(-50%, -50%)',
                          width: '24px',
                          height: '24px',
                          background: 'white',
                          borderRadius: '50%',
                          boxShadow: '0 0 6px rgba(0,0,0,0.5)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'ew-resize',
                        }}
                      >
                        <span style={{ fontSize: '10px', color: '#333', fontWeight: 'bold', userSelect: 'none' }}>⟷</span>
                      </div>
                    </div>
                  )}
                  {/* Labels */}
                  {comparePosition > 5 && comparePosition < 95 && (
                    <>
                      <div
                        className="absolute top-2 left-2 bg-black/60 text-white text-[10px] px-1.5 py-0.5 rounded pointer-events-none"
                        style={{ zIndex: 11 }}
                      >
                        After
                      </div>
                      <div
                        className="absolute top-2 right-2 bg-black/60 text-white text-[10px] px-1.5 py-0.5 rounded pointer-events-none"
                        style={{ zIndex: 11 }}
                      >
                        Before
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center text-gray-500">
                Click Execute to generate preview
              </div>
            )}
          </div>

          {/* Apply Button - Bottom Right */}
          <div className="px-4 py-3 bg-gray-800/50 border-t border-gray-700 flex-shrink-0">
            <button
              onClick={handleApply}
              disabled={!previewImage}
              className="w-full bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white py-2 rounded font-semibold transition-colors"
            >
              Apply Pixelation
            </button>
          </div>
        </div>

        {/* Eyedropper Modal */}
        <EyedropperModal
          isOpen={isEyedropperOpen}
          onClose={() => setIsEyedropperOpen(false)}
          imageDataUrl={layer.imageData}
          pixelatedImageUrl={previewImage ?? undefined}
          onAddColors={handleEyedropperColors}
        />

        {/* GeoPixels Palette Modal */}
        <GeoPixelsPaletteModal
          isOpen={isGeoPixelsPaletteOpen}
          onClose={() => setIsGeoPixelsPaletteOpen(false)}
          onAddColors={handleGeoPixelsColors}
        />

        {/* Gradient Picker Modal */}
        <GradientPickerModal
          isOpen={isGradientPickerOpen}
          onClose={() => setIsGradientPickerOpen(false)}
          imageDataUrl={layer.imageData}
          pixelatedImageUrl={previewImage ?? undefined}
          onAddColors={handleEyedropperColors}
        />

        {/* Group Noise Modal */}
        <GroupNoiseModal
          isOpen={isGroupNoiseOpen}
          onClose={() => setIsGroupNoiseOpen(false)}
          palette={getPalette()}
          onApply={(reduced) => {
            setCustomPaletteInput(reduced.join(', '));
            if (paletteMode !== 'custom') setPaletteMode('custom');
          }}
        />

        {/* Sampling Mask Modal */}
        <SamplingMaskModal
          isOpen={isSamplingMaskModalOpen}
          onClose={() => setIsSamplingMaskModalOpen(false)}
          imageData={layer.imageData}
          existingMask={samplingMask}
          onApply={(mask, w, h) => {
            setSamplingMask(mask);
            setSamplingMaskDims({ w, h });
          }}
        />

        {/* Presets Modal */}
        {isPresetsModalOpen && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50" onClick={() => setIsPresetsModalOpen(false)}>
            <div className="bg-gray-800 border border-gray-600 rounded-lg shadow-xl w-96 max-h-[80vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between px-4 py-3 border-b border-gray-700">
                <h3 className="text-sm font-semibold text-gray-200">Pixelation Presets</h3>
                <button onClick={() => setIsPresetsModalOpen(false)} className="text-gray-400 hover:text-white text-lg">×</button>
              </div>

              {/* Save new preset */}
              <div className="px-4 py-3 border-b border-gray-700 flex gap-2">
                <input
                  type="text"
                  placeholder="Preset name..."
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') savePreset(presetName); }}
                  className="flex-1 bg-gray-900 border border-gray-600 rounded px-2 py-1.5 text-sm text-gray-200"
                />
                <button
                  onClick={() => savePreset(presetName)}
                  disabled={!presetName.trim()}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:bg-gray-600 disabled:cursor-not-allowed text-white text-xs font-medium rounded transition-colors"
                >
                  Save Current
                </button>
              </div>

              {/* Preset list */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {presets.length === 0 ? (
                  <div className="text-center text-sm text-gray-500 py-8">No presets saved yet</div>
                ) : (
                  presets.map((preset, idx) => (
                    <div key={idx} className="flex items-center gap-1 bg-gray-900 rounded p-2 group">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm text-gray-200 truncate">{preset.name}</div>
                        <div className="text-xs text-gray-500 truncate">
                          {preset.settings.paletteMode} · {preset.settings.targetHeight}px · {preset.settings.resamplingMethod}
                        </div>
                      </div>
                      <button
                        onClick={() => loadPreset(preset.settings)}
                        className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white text-xs rounded transition-colors flex-shrink-0"
                      >
                        Load
                      </button>
                      <button
                        onClick={() => movePreset(idx, 'up')}
                        disabled={idx === 0}
                        className="px-1.5 py-1 bg-gray-700 hover:bg-gray-600 text-gray-400 text-xs rounded transition-colors disabled:opacity-30 flex-shrink-0"
                      >
                        ↑
                      </button>
                      <button
                        onClick={() => movePreset(idx, 'down')}
                        disabled={idx === presets.length - 1}
                        className="px-1.5 py-1 bg-gray-700 hover:bg-gray-600 text-gray-400 text-xs rounded transition-colors disabled:opacity-30 flex-shrink-0"
                      >
                        ↓
                      </button>
                      <button
                        onClick={() => deletePreset(idx)}
                        className="px-1.5 py-1 bg-red-800 hover:bg-red-700 text-red-300 text-xs rounded transition-colors flex-shrink-0"
                      >
                        ×
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    )} />
  );
};

export default PixelatorModal;
