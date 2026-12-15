import { t as translate } from "../../lib/i18n"
import { useCallback, useEffect, useRef, useState } from "react";
import { captureManualExitImage, clearCandidates, confirmDetection, confirmExitDetection, detectFire, getActiveLanes, getRecentHistory, manualCheckIn, prepareExit, uploadSessionImage, type ExitSession, type FireSignalEvent, type PriceContext } from "./api";
import { apiClient } from '../../api/client.ts';
import LaneSelector from "./components/LaneSelector";
import VideoSelector from "./components/VideoSelector";
import VideoPlayer from "./components/VideoPlayer";
import ResultPanel from "./components/ResultPanel";
import ConfirmationPanel from "./components/ConfirmationPanel";
import RecentHistory from "./components/RecentHistory";
import ErrorPanel from "./components/ErrorPanel";
import ImageComparison from "./components/ImageComparison";
import ExitSummary from "./components/ExitSummary";
import FireAlert from "./components/FireAlert";
import { useStationShortcuts } from "./hooks/useStationShortcuts";
import { useAlprDetection } from "./hooks/useAlprDetection";
import type { ApiError, Lane, RecentHistoryItem } from "./types";
import { DetectionImage } from "../../components/DetectionImage";
import { useAuth } from "../auth/AuthContext";
import { can } from "../../lib/permissions";
export default function StationPage() {
  const { user } = useAuth();
  const mayReadTransactions = can(user, 'transactions.read');
  const mayCheckOut = can(user, 'checkout.create');
  const stationRoot = useRef<HTMLElement>(null);
  useStationShortcuts(stationRoot);
  const [inputMode, setInputMode] = useState<'image' | 'video'>('video');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [selectedLaneId, setSelectedLaneId] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [videoName, setVideoName] = useState("");
  const [history, setHistory] = useState<RecentHistoryItem[]>([]);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [exitSession, setExitSession] = useState<ExitSession | null>(null);
  const [exitBusy, setExitBusy] = useState(false);
  const [manualPlate, setManualPlate] = useState('');
  const [manualImageFile, setManualImageFile] = useState<File | null>(null);
  const manualPlateRef = useRef<HTMLInputElement>(null);
  const entryPickerRef = useRef<HTMLInputElement>(null);
  const exitPickerRef = useRef<HTMLInputElement>(null);
  const [useTicketCode, setUseTicketCode] = useState(false);
  const [lostTicket, setLostTicket] = useState(false);
  const [customerClasses, setCustomerClasses] = useState<{ id: string; code?: string; name: string }[]>([]);
  const [classesLoaded, setClassesLoaded] = useState(false);
  const [activePricingRules, setActivePricingRules] = useState<{ vehicle_type: string; ticket_kind: PriceContext['ticket_kind']; customer_class: string }[]>([]);
  const [classId, setClassId] = useState('');
  const [vehicleType, setVehicleType] = useState('CAR');
  const [ticketKind, setTicketKind] = useState<PriceContext['ticket_kind']>('HOURLY');
  const [zoneId, setZoneId] = useState('');
  const [fireAlert, setFireAlert] = useState<FireSignalEvent | null>(null);
  const [fireUnavailable, setFireUnavailable] = useState(false);
  const fireRequestBusy = useRef(false);
  const fireIncidentLatched = useRef(false);
  const fireMonitorGeneration = useRef(0);
  const nextFireAttempt = useRef(0);
  const selectedLane = lanes.find(lane => lane.id === selectedLaneId);
  const scopedLane = selectedLane?.building_id ? selectedLane : undefined;
  const isOut = selectedLane?.direction === 'OUT';
  const selectedClassCode = customerClasses.find(item => item.id === classId)?.code;
  const hasMatchingPriceRule =
    activePricingRules.length === 0 ||
    !selectedClassCode ||
    activePricingRules.some(
      rule =>
        rule.vehicle_type === vehicleType &&
        rule.ticket_kind === ticketKind &&
        rule.customer_class === selectedClassCode,
    );
  const vehicleTicketKinds = new Set(
    activePricingRules.filter(rule => rule.vehicle_type === vehicleType).map(rule => rule.ticket_kind),
  );
  const syncPricingSelection = useCallback(
    (
      nextVehicle: string,
      nextKind: PriceContext['ticket_kind'],
      nextClassId: string,
      rules = activePricingRules,
      classes = customerClasses,
    ) => {
      if (!rules.length || !classes.length) {
        setVehicleType(nextVehicle);
        setTicketKind(nextKind);
        setClassId(nextClassId);
        return;
      }
      const classByCode = new Map(classes.filter(c => c.code).map(c => [c.code!, c.id]));
      const currentCode = classes.find(c => c.id === nextClassId)?.code;
      const exactMatch =
        currentCode &&
        rules.some(
          r => r.vehicle_type === nextVehicle && r.ticket_kind === nextKind && r.customer_class === currentCode,
        );
      if (exactMatch) {
        setVehicleType(nextVehicle);
        setTicketKind(nextKind);
        setClassId(nextClassId);
        return;
      }
      const sameKindRule = rules.find(
        r => r.vehicle_type === nextVehicle && r.ticket_kind === nextKind && classByCode.has(r.customer_class),
      );
      if (sameKindRule) {
        setVehicleType(nextVehicle);
        setTicketKind(nextKind);
        setClassId(classByCode.get(sameKindRule.customer_class)!);
        return;
      }
      setVehicleType(nextVehicle);
      setTicketKind(nextKind);
      setClassId(nextClassId);
    },
    [activePricingRules, customerClasses],
  );
  const priceContext: PriceContext | undefined = scopedLane && classId ? { vehicle_type: vehicleType, ticket_kind: ticketKind, customer_class_id: classId, ...(zoneId ? { zone_id: zoneId } : {}) } : undefined;
  const missingPriceContext = (): ApiError => classesLoaded && customerClasses.length === 0
    ? { status: 409, code: 'CUSTOMER_CLASS_NOT_CONFIGURED', message: 'Tòa nhà chưa có hạng khách. Quản trị viên cần cấu hình hạng khách và biểu phí trước khi check-in.' }
    : { status: 422, code: 'PRICE_CONTEXT_REQUIRED', message: 'Chọn hạng khách và loại vé trước khi check-in.' };
  const [editingPlate, setEditingPlate] = useState(false);
  const manualKey = useRef(crypto.randomUUID());
  const confirming = useRef(false);
  const {
    state,
    result,
    error: detectionError,
    detect,
    retry,
    reset,
    beginConfirm,
    completePreview,
    completeConfirm,
    failConfirm
  } = useAlprDetection();
  const refreshHistory = useCallback(async () => {
    if (!mayReadTransactions) { setHistory([]); return; }
    try {
      setHistory(await getRecentHistory());
    } catch {/* history is secondary */}
  }, [mayReadTransactions]);
  useEffect(() => {
    void (async () => {
      try {
        setLanes(await getActiveLanes());
      } catch (e) {
        setActionError(e as ApiError);
      }
      await refreshHistory();
    })();
  }, [refreshHistory]);
  useEffect(() => {
    const buildingId = scopedLane?.building_id;
    if (!buildingId || isOut) return;
    const controller = new AbortController();
    setClassesLoaded(false);
    Promise.all([
      apiClient.get<{ id: string; code?: string; name: string }[]>('/api/v1/pricing/customer-classes', { params: { building_id: buildingId }, signal: controller.signal }),
      apiClient
        .get<{ active_from: string; rules: { vehicle_type: string; ticket_kind: PriceContext['ticket_kind']; customer_class: string }[] }[]>(
          '/api/v1/pricing/versions',
          { params: { building_id: buildingId }, signal: controller.signal },
        )
        .catch(() => []),
    ])
      .then(([items, versions]) => {
        if (controller.signal.aborted) return;
        setCustomerClasses(items);
        const now = Date.now();
        const effective =
          versions.find(v => !Number.isNaN(Date.parse(v.active_from)) && Date.parse(v.active_from) <= now) ??
          versions[0];
        const rules = effective?.rules ?? [];
        setActivePricingRules(rules);
        if (items.length) {
          const matchingClass = rules.length
            ? items.find(
                c =>
                  c.code &&
                  rules.some(r => r.ticket_kind === 'HOURLY' && r.customer_class === c.code),
              ) ??
              items.find(c => c.code && rules.some(r => r.customer_class === c.code))
            : undefined;
          setClassId((matchingClass ?? items[0]).id);
        } else {
          setClassId('');
        }
        setClassesLoaded(true);
      })
      .catch(e => { if (!controller.signal.aborted) setActionError(e as ApiError); });
    return () => controller.abort();
  }, [scopedLane?.building_id, isOut]);
  useEffect(() => () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
  }, [videoUrl]);
  useEffect(() => () => clearCandidates(), []);
  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);
  const resetFireMonitoring = () => {
    fireMonitorGeneration.current += 1;
    fireIncidentLatched.current = false;
    nextFireAttempt.current = 0;
    setFireAlert(null);
    setFireUnavailable(false);
  };
  const changeInput = (mode: 'image' | 'video') => {
    if (confirming.current) return;
    resetFireMonitoring();
    setInputMode(mode); setImageFile(null); setImageUrl(''); setVideoUrl(''); setVideoName('');
    setTransactionId(null); setEditingPlate(false); setActionError(null);
    setExitSession(null);
    clearCandidates(); reset();
  };
  const chooseImage = (file: File | null) => {
    if (confirming.current) return;
    resetFireMonitoring();
    setExitSession(null);
    clearCandidates(); reset(); setTransactionId(null); setEditingPlate(false);
    setImageFile(null); setImageUrl(''); setActionError(null);
    if (!file) return;
    const normalizedFile = normalizeStationImage(file);
    if (!normalizedFile || normalizedFile.size > 5 * 1024 * 1024) {
      setActionError({ status: 422, code: 'INVALID_IMAGE', message: translate("Chọn ảnh JPEG/PNG không quá 5MB.") }); return;
    }
    setImageFile(normalizedFile); setImageUrl(URL.createObjectURL(normalizedFile));
  };
  const onVideo = (file: File, url: string) => {
    if (confirming.current) { URL.revokeObjectURL(url); return; }
    resetFireMonitoring();
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(url);
    setVideoName(file.name);
    setTransactionId(null);
    setExitSession(null);
    setEditingPlate(false);
    clearCandidates();
    reset();
  };
  const monitorFire = useCallback(async (image: Blob, demoMode = false) => {
    if (!selectedLane || fireRequestBusy.current || Date.now() < nextFireAttempt.current) return;
    fireRequestBusy.current = true;
    const generation = fireMonitorGeneration.current;
    try {
      const events = await detectFire(image, selectedLane.camera_id ?? selectedLane.id, selectedLane.building_id, undefined, demoMode);
      if (generation !== fireMonitorGeneration.current) return;
      setFireUnavailable(false);
      const event = events.reduce<FireSignalEvent | null>((highest, item) => !highest || item.confidence > highest.confidence ? item : highest, null);
      if (!event) {
        fireIncidentLatched.current = false;
        return;
      }
      if (fireIncidentLatched.current) return;
      fireIncidentLatched.current = true;
      setFireAlert(event);
    } catch {
      if (generation !== fireMonitorGeneration.current) return;
      nextFireAttempt.current = Date.now() + 10_000;
      setFireUnavailable(true);
    } finally {
      fireRequestBusy.current = false;
    }
  }, [selectedLane]);
  const onFrame = useCallback(async (image: Blob, videoTimeMs?: number) => {
    if (confirming.current || transactionId) return;
    if (!selectedLaneId) {
      setActionError({
        status: 422,
        code: "LANE_REQUIRED",
        message: translate("Vui lòng chọn Lane trước khi capture.")
      });
      return;
    }
    setActionError(null);
    void monitorFire(image, inputMode === 'image');
    const detection = await detect(image, selectedLaneId, { inputKind: inputMode === 'image' ? 'IMAGE_UPLOAD' : 'VIDEO_FRAME', videoTimeMs });
    const detectedType = detection?.vehicle_type?.toUpperCase()
    if (detectedType === 'CAR' || detectedType === 'MOTORBIKE' || detectedType === 'BICYCLE') {
      syncPricingSelection(detectedType, ticketKind, classId)
    }
  }, [detect, monitorFire, selectedLaneId, transactionId, inputMode, syncPricingSelection, ticketKind, classId]);
  const changeLane = (laneId: string) => {
    if (confirming.current) return;
    resetFireMonitoring();
    const nextLane = lanes.find(lane => lane.id === laneId);
    if (nextLane?.building_id !== scopedLane?.building_id || nextLane?.direction === 'OUT') {
      setCustomerClasses([]); setActivePricingRules([]); setClassId(''); setClassesLoaded(false);
    }
    setSelectedLaneId(laneId);
    setExitSession(null);
    setManualPlate('');
    setManualImageFile(null);
    setUseTicketCode(false);
    setLostTicket(false);
    setEditingPlate(false);
    setTransactionId(null);
    setActionError(null);
    manualKey.current = crypto.randomUUID();
    clearCandidates();
    reset();
  };
  const confirm = async (detectionId: string, plate?: string) => {
    if (confirming.current) return;
    if (isOut && !mayCheckOut) throw { status: 403, code: 'FORBIDDEN', message: 'Bạn không có quyền thu tiền và cho xe ra.' };
    if (!isOut && scopedLane && !priceContext) { setActionError(missingPriceContext()); return; }
    confirming.current = true;

    setActionError(null);
    beginConfirm();
    try {
      if (isOut) {
        const confirmedPlate = plate ?? result?.normalized_plate_number ?? result?.raw_plate_number ?? '';
        const exitImageUrl = await confirmExitDetection(detectionId, selectedLaneId, confirmedPlate);
        const session = await prepareExit(selectedLaneId, confirmedPlate, exitImageUrl, undefined, { isLostTicket: lostTicket, vehicleTypeOut: vehicleType });
        setExitSession(session); setTransactionId(session.session_id);
        completePreview();
        return;
      }
      const outcome = await confirmDetection(detectionId, selectedLaneId, plate ? {
        accepted: false,
        confirmed_plate_number: plate
      } : {
        accepted: true,
        confirmed_plate_number: result?.normalized_plate_number ?? result?.raw_plate_number ?? undefined
      }, priceContext);
      setTransactionId(outcome.transactionId);
      completeConfirm();
      await refreshHistory();
    } catch (e) {
      const value = e as ApiError;
      setActionError(value);
      failConfirm();
      throw value;
    } finally {
      confirming.current = false;
    }
  };
  const confirmManual = async () => {
    if (confirming.current || !selectedLaneId || state === 'detecting' || state === 'reading') return;
    if (isOut && !mayCheckOut) { setActionError({ status: 403, code: 'FORBIDDEN', message: 'Bạn không có quyền thu tiền và cho xe ra.' }); return; }
    if (!isOut && scopedLane && !priceContext) { setActionError(missingPriceContext()); return; }
    confirming.current = true;
    beginConfirm();
    setActionError(null);
    try {
      if (isOut) {
        let exitImageUrl: string | undefined;
        if (!useTicketCode) {
          if (result?.candidate_id) {
            try {
              exitImageUrl = await confirmExitDetection(result.candidate_id, selectedLaneId, manualPlate);
            } catch {
              // Fall back to direct image upload if candidate is stale or unavailable.
            }
          }
          if (!exitImageUrl && imageFile) {
            exitImageUrl = await captureManualExitImage(imageFile, selectedLaneId, manualPlate);
          }
        }
        let session = await prepareExit(selectedLaneId, manualPlate, exitImageUrl, undefined, { useTicketCode, isLostTicket: lostTicket, vehicleTypeOut: vehicleType });
        if (useTicketCode && manualImageFile) {
          const uploadedExitImageUrl = await uploadSessionImage(
            session.session_id,
            'exit',
            manualImageFile,
          );
          session = await prepareExit(
            selectedLaneId,
            manualPlate,
            uploadedExitImageUrl,
            session.session_id,
            {
              useTicketCode: true,
              isLostTicket: lostTicket,
              vehicleTypeOut: vehicleType,
            },
          );
        }
        setExitSession(session); setTransactionId(session.session_id);
        completePreview();
        return;
      }
      const outcome = await manualCheckIn(selectedLaneId, manualPlate, `manual-${manualKey.current}`, priceContext, useTicketCode);
      setTransactionId(outcome.transactionId);
      if (useTicketCode && manualImageFile) {
        try {
          await uploadSessionImage(
            outcome.transactionId,
            'entry',
            manualImageFile,
          );
        } catch {
          completeConfirm();
          setActionError({
            status: 500,
            code: 'ENTRY_IMAGE_UPLOAD_FAILED',
            message:
              'Check-in đã thành công nhưng chưa lưu được ảnh xe vào. ' +
              'Không tạo lại phiên mới.',
          });
          await refreshHistory();
          return;
        }
      }
      completeConfirm();
      await refreshHistory();
    } catch (error) {
      setActionError(error as ApiError);
      failConfirm();
    } finally { confirming.current = false; }
  };
  const statusLabel: Record<typeof state, string> = {
    idle: translate("Đang chờ frame..."),
    detecting: translate("Đang gửi frame..."),
    reading: translate("Đang đọc biển số..."),
    stable: translate("Kết quả ổn định."),
    needs_confirmation: translate("Cần Operator xác nhận."),
    confirming: isOut ? 'Đang tra xe và tính phí…' : translate("Đang tạo check-in..."),
    preview_ready: 'Đã tìm thấy giao dịch. Chờ đối chiếu và xác nhận checkout.',
    success: isOut ? 'Checkout hoàn tất. Barrier mô phỏng đã mở.' : translate("Check-in thành công."),
    error: translate("Xử lý thất bại.")
  };
  const laneBadgeState: Record<typeof state, string> = {
    idle: 'SẴN SÀNG',
    detecting: 'ĐANG GỬI FRAME',
    reading: 'ĐANG ĐỌC BIỂN',
    stable: 'ỔN ĐỊNH',
    needs_confirmation: 'CHỜ XÁC NHẬN',
    confirming: 'ĐANG XÁC NHẬN',
    preview_ready: 'CHỜ CHECKOUT',
    success: 'HOÀN TẤT',
    error: 'LỖI',
  };
  const resultStatusLabel: Record<typeof state, string> = {
    idle: 'Sẵn sàng',
    detecting: 'Đang gửi frame',
    reading: 'Đang đọc biển',
    stable: 'Ổn định',
    needs_confirmation: 'Chờ xác nhận',
    confirming: 'Đang xác nhận',
    preview_ready: 'Chờ checkout',
    success: 'Hoàn tất',
    error: 'Lỗi',
  };
  const error = actionError ?? detectionError;
  const locked = state === 'confirming' || exitBusy;
  const nextVehicle = () => {
    if (confirming.current) return;
    setExitSession(null); setTransactionId(null); setEditingPlate(false); setManualPlate(''); setManualImageFile(null); setLostTicket(false);
    setActionError(null); manualKey.current = crypto.randomUUID(); clearCandidates(); reset();
  };
  const returnToLookup = () => {
    if (!exitSession || confirming.current) return;
    setManualPlate(exitSession.ticket_code ?? exitSession.license_plate ?? manualPlate);
    setUseTicketCode(Boolean(exitSession.ticket_code));
    setManualImageFile(null);
    setLostTicket(false);
    setExitSession(null);
    setTransactionId(null);
    setActionError(null);
    setEditingPlate(false);
    clearCandidates();
    reset();
    requestAnimationFrame(() => manualPlateRef.current?.focus());
  };
  const captureExitImage = () => {
    if (confirming.current) return;
    exitPickerRef.current?.click();
  };
  const attachSessionPhoto = async (
    direction: 'entry' | 'exit',
    file: File | null,
  ) => {
    if (!file || !exitSession || confirming.current) return;
    const image = normalizeStationImage(file);
    if (
      !image || image.size === 0 || image.size > 5 * 1024 * 1024
    ) {
      setActionError({
        status: 422,
        code: 'INVALID_IMAGE',
        message: 'Chỉ chọn ảnh JPEG/PNG không quá 5 MB.',
      });
      return;
    }
    confirming.current = true;
    setExitBusy(true);
    setActionError(null);
    try {
      const imageUrl = await uploadSessionImage(
        exitSession.session_id,
        direction,
        image,
      );
      const updatedSession = await prepareExit(
        exitSession.laneId,
        exitSession.ticket_code ?? exitSession.license_plate ?? '',
        direction === 'exit'
          ? imageUrl
          : (exitSession.exit_image_url ?? undefined),
        exitSession.session_id,
        {
          isLostTicket: exitSession.is_lost_ticket,
          vehicleTypeOut: exitSession.vehicle_type_out ?? undefined,
        },
      );
      setExitSession(updatedSession);
    } catch (error) {
      setActionError(error as ApiError);
    } finally {
      confirming.current = false;
      setExitBusy(false);
    }
  };
  const attachExitImageToSession = async (file: File): Promise<string> => {
    const normalizedFile = normalizeStationImage(file);
    if (!normalizedFile || normalizedFile.size > 5 * 1024 * 1024) {
      throw { status: 422, code: 'INVALID_IMAGE', message: translate("Chọn ảnh JPEG/PNG không quá 5MB.") };
    }
    const identifier = exitSession?.license_plate ?? exitSession?.ticket_code ?? manualPlate ?? 'MANUALEXIT';
    return captureManualExitImage(normalizedFile, exitSession?.laneId ?? selectedLaneId, identifier);
  };
  return <section ref={stationRoot} className="stack scan-page">
    <input ref={entryPickerRef} type="file" accept="image/jpeg,image/png" style={{ display: 'none' }} onChange={event => {
      const file = event.target.files?.[0] ?? null;
      event.target.value = '';
      void attachSessionPhoto('entry', file);
    }} />
    <input ref={exitPickerRef} type="file" accept="image/jpeg,image/png" style={{ display: 'none' }} onChange={event => {
      const file = event.target.files?.[0] ?? null;
      event.target.value = '';
      void attachSessionPhoto('exit', file);
    }} />
    {fireAlert && <FireAlert event={fireAlert} laneName={selectedLane?.name ?? fireAlert.camera_id} onDismiss={() => setFireAlert(null)} />}
    {fireUnavailable && <p role="status" className="alert alert-warning station-action-alert">
      {translate("Giám sát cháy tạm thời gián đoạn. Hệ thống sẽ thử lại khi có khung hình tiếp theo.")}
    </p>}
    <header className={`scan-hero scan-hero--cockpit${exitSession ? ' scan-hero--checkout' : ''}`}>
      <div className="scan-hero-copy">
        <div className="scan-hero-title-row">
          <h2>{exitSession ? 'Checkout xe ra' : translate("Trạm quét biển số")}</h2>
          <span className={`scan-live-status scan-live-status--${state}`}>
            <span className="scan-live-dot" aria-hidden="true" />
            <span>{statusLabel[state]}</span>
          </span>
        </div>
      </div>
      <div className="scan-hero-actions">
        <span className={`scan-state scan-state--lane${isOut ? ' is-out' : ' is-in'}`}>
          {isOut ? 'LÀN RA' : 'LÀN VÀO'} · {laneBadgeState[state]}
        </span>
      </div>
    </header>

    {!exitSession && <div className={`scan-toolbar${!isOut && scopedLane ? ' has-pricing' : ''}`}>
      <label className="field scan-control-group">
        <span>{translate("Chế độ nhận diện")}</span>
        <span className="scan-select-wrap">
          <select className="scan-select" aria-label={translate("Chế độ nhận diện")} value={inputMode} disabled={locked} onChange={event => changeInput(event.target.value as 'image' | 'video')}>
            <option value="image">{translate("Ảnh JPEG/PNG")}</option>
            <option value="video">Video MP4</option>
          </select>
        </span>
      </label>
      <LaneSelector lanes={lanes} selectedLaneId={selectedLaneId} onChange={changeLane} disabled={state === "detecting" || state === "reading" || locked} />
      {inputMode === 'video' ? (
        <VideoSelector onVideoSelected={onVideo} fileName={videoName} disabled={locked} />
      ) : (
        <div className="field scan-control-group scan-file-field">
          <span className="scan-field-label">{translate("Ảnh đầu vào")}</span>
          <label className={`scan-file-picker${locked ? ' is-disabled' : ''}`} htmlFor="station-image-file">
            <input id="station-image-file" className="scan-file-input-hidden" aria-label={translate("Ảnh đầu vào")} type="file" accept="image/jpeg,image/png" disabled={locked} onChange={event => chooseImage(event.target.files?.[0] ?? null)} />
            <span className="scan-file-btn">{translate("Chọn ảnh")}</span>
            <span className={`scan-file-label${imageFile ? '' : ' is-placeholder'}`} title={imageFile?.name}>
              {imageFile ? imageFile.name : translate("Chưa chọn ảnh JPEG/PNG")}
            </span>
          </label>
        </div>
      )}
      {!isOut && scopedLane && <>
        <label className="field scan-control-group scan-pricing-control">
          <span>Loại xe</span>
          <span className="scan-select-wrap">
            <select className="scan-select" value={vehicleType} onChange={e => syncPricingSelection(e.target.value, ticketKind, classId)}>
              <option value="CAR">Ô tô</option>
              <option value="MOTORBIKE">Xe máy</option>
              <option value="BICYCLE">Xe đạp</option>
            </select>
          </span>
        </label>
        <label className="field scan-control-group scan-pricing-control">
          <span>Loại vé</span>
          <span className="scan-select-wrap">
            <select className="scan-select" value={ticketKind} onChange={e => syncPricingSelection(vehicleType, e.target.value as PriceContext['ticket_kind'], classId)}>
              <option value="HOURLY">{activePricingRules.length && !vehicleTicketKinds.has('HOURLY') ? 'Theo giờ (chưa có giá)' : 'Theo giờ'}</option>
              <option value="DAILY">{activePricingRules.length && !vehicleTicketKinds.has('DAILY') ? 'Ngày (chưa có giá)' : 'Ngày'}</option>
              <option value="MONTHLY">{activePricingRules.length && !vehicleTicketKinds.has('MONTHLY') ? 'Tháng (chưa có giá)' : 'Tháng'}</option>
              <option value="NIGHT">{activePricingRules.length && !vehicleTicketKinds.has('NIGHT') ? 'Đêm (chưa có giá)' : 'Đêm'}</option>
            </select>
          </span>
        </label>
        <label className="field scan-control-group scan-pricing-control">
          <span>Hạng khách</span>
          <span className="scan-select-wrap">
            <select className="scan-select" value={classId} onChange={e => setClassId(e.target.value)}>
              <option value="">Chọn hạng khách</option>
              {customerClasses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </span>
        </label>
        {(ticketKind === 'DAILY' || ticketKind === 'MONTHLY') && (
          <label className="field scan-control-group scan-toolbar-zone">
            <span>Mã khu vực (nếu có nhiều gói)</span>
            <input className="scan-toolbar-input" value={zoneId} onChange={e => setZoneId(e.target.value)} />
          </label>
        )}
      </>}
    </div>}
    {!exitSession && !isOut && scopedLane && classesLoaded && customerClasses.length === 0 && (
      <p role="alert" className="alert alert-danger station-action-alert">
        Tòa nhà chưa có hạng khách. Quản trị viên cần cấu hình hạng khách và biểu phí trước khi check-in.
      </p>
    )}
    {!exitSession && !isOut && scopedLane && !hasMatchingPriceRule && (
      <p role="status" className="alert alert-warning station-action-alert">
        Chưa cấu hình bảng giá cho tổ hợp loại xe, loại vé và hạng khách đang chọn. Vui lòng chọn tổ hợp khác (hoặc cấu hình thêm bảng giá trong Cài đặt) trước khi xác nhận.
      </p>
    )}
    {isOut && !mayCheckOut && <p role="alert" className="alert alert-danger">Bạn không có quyền thu tiền và cho xe ra tại trạm.</p>}

    {exitSession ? <div className="grid-2 scan-grid station-checkout-grid">
      <ExitSummary
        key={`${exitSession.session_id}:${exitSession.check_in_image_url ?? ''}:${exitSession.exit_image_url ?? ''}`}
        session={exitSession}
        laneName={selectedLane?.name ?? 'Làn ra'}
        photoError={actionError?.message}
        photoBusy={exitBusy}
        onBusyChange={busy => { confirming.current = busy; setExitBusy(busy); }}
        onCompleted={() => { completeConfirm(); void refreshHistory(); }}
        onNext={nextVehicle}
        onBack={returnToLookup}
        onRequireExitImage={captureExitImage}
        onRequireEntryImage={() => entryPickerRef.current?.click()}
        onAttachExitImage={attachExitImageToSession}
        onSessionUpdated={updated => setExitSession(updated)}
      />
      <ImageComparison entryImage={exitSession.check_in_image_url} exitImage={exitSession.exit_image_url} plate={exitSession.license_plate ?? exitSession.ticket_code ?? 'Không có biển số'} />
    </div> : <div className="grid-2 scan-grid">
      <div className="card scan-video">
        <div className="scan-card-head scan-card-head--compact">
          <h3>{translate("Luồng hình ảnh")}</h3>
          {inputMode === 'video' ? (
            <span className="scan-state">VIDEO MP4</span>
          ) : (
            <button type="button" className="btn btn-primary btn-small scan-detect-btn" data-station-shortcut="capture" aria-keyshortcuts="F2" disabled={!imageFile || !selectedLaneId || state === 'detecting' || state === 'reading' || locked || Boolean(transactionId)} onClick={() => { if (imageFile) void onFrame(imageFile).catch(() => undefined); }}>{translate("Nhận diện ảnh")}</button>
          )}
        </div>
        {inputMode === 'video' ? (
          <VideoPlayer key={`${selectedLaneId}:${videoUrl || "empty"}`} videoUrl={videoUrl} bbox={result?.bbox ?? null} onFrameCaptured={onFrame} onMonitoringFrame={monitorFire} suspended={editingPlate || state === 'confirming' || Boolean(transactionId)} monitoringSuspended={Boolean(fireAlert)} />
        ) : (
          <div className="stack scan-image-stage">
            {imageUrl ? (
              <div className="scan-image-preview-frame">
                <DetectionImage key={imageUrl} src={imageUrl} bbox={result?.bbox ? { x: result.bbox[0], y: result.bbox[1], w: result.bbox[2] - result.bbox[0], h: result.bbox[3] - result.bbox[1] } : null} />
              </div>
            ) : (
              <div className="video-placeholder" style={{ position: "relative", display: "grid", placeItems: "center" }}>
                <div className="bbox"><span>{translate("SẴN SÀNG")}</span></div>
                <span className="video-placeholder-caption">{translate("Chọn ảnh JPEG/PNG để bắt đầu.")}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <aside className="card scan-result">
        <div className="scan-card-head scan-card-head--compact">
          <h3>{translate("Kết quả nhận diện")}</h3>
          <span className={`scan-state scan-state--${state}`}>{translate("Trạng thái:")} {resultStatusLabel[state]}</span>
        </div>
        {transactionId && <p role="status" className="alert alert-success scan-tx-alert">Mã giao dịch: <strong>{transactionId}</strong></p>}
        <ResultPanel
          result={result}
          actions={
            <ConfirmationPanel
              key={result?.candidate_id ?? result?.detection_id ?? "none"}
              onEditingChange={setEditingPlate}
              disabled={state === 'detecting' || state === 'reading' || locked || Boolean(transactionId) || (isOut && !mayCheckOut)}
              result={result}
              onConfirmCorrect={id => confirm(id)}
              onConfirmCorrection={(id, plate) => confirm(id, plate)}
            />
          }
        />
        <form className="stack scan-manual-form" onSubmit={event => { event.preventDefault(); void confirmManual(); }}>
          <div className="scan-manual-head">
            <h4>{isOut ? 'Tra phiên xe ra' : translate("Check-in thủ công")}</h4>
            {scopedLane && <label className="checkbox-row scan-manual-ticket-toggle"><input type="checkbox" checked={useTicketCode} onChange={e => {
              setUseTicketCode(e.target.checked);
              if (e.target.checked) setVehicleType('BICYCLE');
              setManualPlate('');
              setManualImageFile(null);
              manualKey.current = crypto.randomUUID();
            }} /><span>Dùng mã vé thay biển số (xe đạp)</span></label>}
          </div>
          {useTicketCode && <label className="field">
            <span>{isOut ? 'Ảnh xe đạp lúc ra' : 'Ảnh xe đạp lúc vào'}</span>
            <input type="file" accept="image/jpeg,image/png" disabled={locked || Boolean(transactionId)} onChange={event => {
              const file = event.target.files?.[0] ?? null;
              if (file && (!['image/jpeg', 'image/png'].includes(file.type) || file.size === 0 || file.size > 5 * 1024 * 1024)) {
                setManualImageFile(null);
                setActionError({ status: 422, code: 'INVALID_IMAGE', message: 'Chỉ chọn ảnh JPEG/PNG không quá 5 MB.' });
                return;
              }
              setManualImageFile(file);
              setActionError(null);
            }} />
            {manualImageFile && <span className="muted">Đã chọn: {manualImageFile.name}</span>}
          </label>}
          {isOut && <div className="form-grid scan-out-manual-options">
            <label className="field"><span>Loại xe nhận diện lúc ra</span><select value={vehicleType} onChange={e => setVehicleType(e.target.value)}><option value="CAR">Ô tô</option><option value="MOTORBIKE">Xe máy</option><option value="BICYCLE">Xe đạp</option></select></label>
            <label className="checkbox-row"><input type="checkbox" checked={lostTicket} onChange={e => setLostTicket(e.target.checked)} /><span>Mất vé / thẻ (áp dụng phí mất vé)</span></label>
          </div>}
          <div className="scan-manual-row">
            <label htmlFor="manual-plate" className="scan-sr-only">{useTicketCode ? 'Mã vé' : translate("Biển số nhập tay")}</label>
            <input id="manual-plate" className="scan-manual-input" ref={manualPlateRef} value={manualPlate} placeholder={useTicketCode ? 'BIKE-001' : '29A12345'} disabled={state === 'confirming' || Boolean(transactionId)} onChange={event => { setManualPlate(event.target.value); manualKey.current = crypto.randomUUID(); }} />
            <button type="submit" className="btn btn-primary btn-small scan-manual-submit" disabled={!selectedLaneId || manualPlate.replace(/[^a-z0-9]/gi, '').length < 3 || state === 'detecting' || state === 'reading' || locked || Boolean(transactionId) || (isOut && !mayCheckOut)}>{isOut ? 'Tra xe và tính phí' : translate("Tạo check-in")}</button>
            {transactionId && <button type="button" className="btn btn-small" data-station-shortcut="next" aria-keyshortcuts="F9" onClick={nextVehicle}>{translate("Xe tiếp theo")}</button>}
          </div>
        </form>
        <ErrorPanel error={error} onRetry={() => {
          setActionError(null);
          setEditingPlate(false);
          void retry().catch(() => undefined);
        }} />
      </aside>
    </div>}

    <div className="scan-shortcuts-bar" aria-label={translate("Phím tắt vận hành")}>
      <span className="scan-shortcuts-title">{translate("Phím tắt:")}</span>
      <span className="scan-shortcut-item"><kbd>F2</kbd> {translate("Chụp / nhận diện")}</span>
      <span className="scan-shortcut-item"><kbd>F4</kbd> {translate("Xác nhận biển số")}</span>
      <span className="scan-shortcut-item"><kbd>F8</kbd> {translate("Thu tiền & mở cổng")}</span>
      <span className="scan-shortcut-item"><kbd>F10</kbd> {translate("Mở cổng miễn phí")}</span>
      <span className="scan-shortcut-item"><kbd>F9</kbd> {translate("Xe tiếp theo")}</span>
    </div>

    <RecentHistory items={history} />
  </section>;
}

function normalizeStationImage(file: File): File | null {
  const extension = file.name.toLowerCase().split('.').pop()
  const inferredType = extension === 'png'
    ? 'image/png'
    : extension === 'jpg' || extension === 'jpeg'
      ? 'image/jpeg'
      : null
  const normalizedType = file.type === 'image/jpg' ? 'image/jpeg' : file.type
  const imageType = normalizedType === 'image/jpeg' || normalizedType === 'image/png'
    ? normalizedType
    : normalizedType === ''
      ? inferredType
      : null
  if (!imageType) return null
  if (file.type === imageType) return file
  return new File([file], file.name, { type: imageType, lastModified: file.lastModified })
}
