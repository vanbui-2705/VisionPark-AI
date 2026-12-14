"""Small PaddleOCR text-recognition adapter used by the ALPR runtime."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from .errors import (
    ALPRDependencyError,
    ALPRInferenceError,
    ALPRModelLoadError,
    ALPRNotReadyError,
    ALPROCRTimeoutError,
)
from .utils import DIGIT_TO_LETTER, LETTER_TO_DIGIT, normalize_plate


@dataclass(frozen=True)
class OCRReadResult:
    raw_text: str | None
    normalized_text: str | None
    confidence: float


@dataclass(frozen=True)
class OCRCandidate:
    """One recognition result produced from a named image variant."""

    raw_text: str
    confidence: float
    source: str


def _has_malformed_serial_dot(raw_text: str | None) -> bool:
    """Return True when a decimal dot in the serial indicates a dropped/extra digit."""
    if not raw_text or "." not in raw_text:
        return False
    segment = re.split(r"[\s\-:]+", raw_text.strip().upper())[-1]
    if "." not in segment:
        return False
    if re.fullmatch(
        r"(?:[A-Z0-9]{3}\.[A-Z0-9]{2}"
        r"|\d{2}[A-Z][A-Z0-9]?[A-Z0-9]{3}\.[A-Z0-9]{2}"
        r"|\d{2}[A-Z][A-Z0-9]?\.[A-Z0-9]{4,5})",
        segment,
    ):
        return False
    return True


def _is_valid_two_row_pair(top_text: str, bottom_text: str) -> bool:
    """Verify two-row plate header (3-4 chars) and serial (4-5 digits) structure."""
    top_clean = re.sub(r"[^A-Z0-9]", "", top_text.upper())
    if len(top_clean) not in (3, 4):
        return False
    top_chars = list(top_clean)
    for idx in (0, 1):
        if not top_chars[idx].isdigit() and top_chars[idx] in LETTER_TO_DIGIT:
            top_chars[idx] = LETTER_TO_DIGIT[top_chars[idx]]
    if (
        top_chars[2].isdigit()
        and top_chars[2] not in {"0", "1"}
        and top_chars[2] in DIGIT_TO_LETTER
    ):
        top_chars[2] = DIGIT_TO_LETTER[top_chars[2]]
    if not re.fullmatch(r"\d{2}[A-Z][A-Z0-9]?", "".join(top_chars)):
        return False

    bottom_clean = re.sub(r"[^A-Z0-9]", "", bottom_text.upper())
    if len(bottom_clean) not in (4, 5):
        return False
    bottom_digits = "".join(
        LETTER_TO_DIGIT.get(ch, ch) if not ch.isdigit() else ch for ch in bottom_clean
    )
    return bottom_digits.isdigit()


def select_plate_candidate(candidates: list[OCRCandidate]) -> OCRReadResult:
    """Choose the plate supported by the most independent image variants."""
    grouped: dict[str, list[OCRCandidate]] = {}
    for candidate in candidates:
        normalized = normalize_plate(candidate.raw_text)
        if not _looks_like_vietnamese_plate(normalized):
            continue
        grouped.setdefault(normalized, []).append(candidate)

    if not grouped:
        return OCRReadResult(None, None, 0.0)

    def support_score(normalized: str, agreeing: list[OCRCandidate]) -> tuple[float, int, float]:
        best_by_family: dict[str, float] = {}
        for candidate in agreeing:
            family = candidate.source.partition(":")[0]
            best_by_family[family] = max(best_by_family.get(family, 0.0), candidate.confidence)
        confidences = list(best_by_family.values())
        average_confidence = sum(confidences) / len(confidences)
        consensus_bonus = 0.08 * (len(confidences) - 1)
        length_bonus = 0.025 * max(0, len(normalized) - 7)
        malformed_dot_penalty = (
            -0.25 if all(_has_malformed_serial_dot(c.raw_text) for c in agreeing) else 0.0
        )
        return (
            average_confidence + consensus_bonus + length_bonus + malformed_dot_penalty,
            len(confidences),
            max(confidences),
        )

    normalized, agreeing = max(
        grouped.items(),
        key=lambda item: support_score(item[0], item[1]),
    )
    best = max(
        agreeing,
        key=lambda candidate: (
            not _has_malformed_serial_dot(candidate.raw_text),
            candidate.confidence,
        ),
    )
    return OCRReadResult(
        best.raw_text,
        normalized,
        max(0.0, min(1.0, float(best.confidence))),
    )


def _looks_like_vietnamese_plate(normalized: str | None) -> bool:
    if not normalized:
        return False
    return bool(re.fullmatch(r"\d{2}[A-Z][A-Z0-9]?\d{4,5}", normalized))


class PaddleOCRTextRecognition:
    """Lazy, recognition-only PaddleOCR provider for detector-generated crops."""

    def __init__(
        self,
        *,
        model_name: str = "latin_PP-OCRv5_mobile_rec",
        device: str = "cpu",
        model_dir: str | None = None,
    ) -> None:
        self.model_name = model_name
        self.device = device
        self.model_dir = model_dir
        self._model: Any = None

    def ensure_loaded(self) -> None:
        if self._model is not None:
            return
        try:
            from paddleocr import TextRecognition
        except ImportError as exc:
            raise ALPRDependencyError("OCR dependency is missing; install backend[ocr].") from exc
        try:
            kwargs: dict[str, Any] = {"model_name": self.model_name, "device": self.device}
            if self.model_dir:
                kwargs["model_dir"] = self.model_dir
            self._model = TextRecognition(**kwargs)
        except Exception as exc:
            raise ALPRModelLoadError(f"Could not load OCR model: {exc}") from exc

    def is_ready(self) -> tuple[bool, str]:
        try:
            self.ensure_loaded()
        except ALPRNotReadyError as exc:
            return False, str(exc)
        return True, f"Loaded OCR model {self.model_name}"

    @classmethod
    def collect_candidates(cls, value: Any, output: list[tuple[str, float]]) -> None:
        """Extract text/score pairs from PaddleOCR v2/v3 result shapes."""
        if value is None:
            return
        if hasattr(value, "json"):
            payload = value.json
            payload = payload() if callable(payload) else payload
            if isinstance(payload, str):
                try:
                    payload = json.loads(payload)
                except json.JSONDecodeError:
                    return
            cls.collect_candidates(payload, output)
            return
        if isinstance(value, dict):
            text = value.get("rec_text") or value.get("text")
            score = value.get("rec_score") or value.get("score")
            if text is not None:
                output.append((str(text), float(score or 0.0)))
                return
            texts = value.get("rec_texts") or value.get("texts")
            scores = value.get("rec_scores") or value.get("scores") or []
            if texts:
                for index, item in enumerate(texts):
                    confidence = scores[index] if index < len(scores) else 0.0
                    output.append((str(item), float(confidence)))
                return
            for item in value.values():
                cls.collect_candidates(item, output)
            return
        if isinstance(value, list | tuple):
            if len(value) == 2 and isinstance(value[0], str):
                output.append((value[0], float(value[1])))
                return
            for item in value:
                cls.collect_candidates(item, output)

    def _predict_single_crop(self, crop: np.ndarray) -> list[tuple[str, float]]:
        """Predict text and scores for a single image crop."""
        if crop is None or getattr(crop, "size", 0) == 0:
            return []
        try:
            try:
                raw_result = list(self._model.predict(input=crop, batch_size=1))
            except TypeError:
                raw_result = list(self._model.predict(crop))
        except TimeoutError as exc:
            raise ALPROCRTimeoutError(f"OCR inference timed out: {exc}") from exc
        except Exception as exc:
            raise ALPRInferenceError(f"OCR inference failed: {exc}") from exc
        candidates: list[tuple[str, float]] = []
        self.collect_candidates(raw_result, candidates)
        return candidates

    def _predict_crops(self, crops: list[np.ndarray]) -> list[list[tuple[str, float]]]:
        """Recognize multiple crop variants in one PaddleOCR batch."""
        if not crops:
            return []
        if len(crops) == 1:
            return [self._predict_single_crop(crops[0])]
        if any(crop is None or getattr(crop, "size", 0) == 0 for crop in crops):
            raise ALPRInferenceError("OCR inference received an empty crop variant")
        try:
            try:
                raw_results = list(self._model.predict(input=crops, batch_size=len(crops)))
            except TypeError:
                raw_results = list(self._model.predict(crops))
        except TimeoutError as exc:
            raise ALPROCRTimeoutError(f"OCR inference timed out: {exc}") from exc
        except Exception as exc:
            raise ALPRInferenceError(f"OCR inference failed: {exc}") from exc
        if len(raw_results) != len(crops):
            raise ALPRInferenceError(
                f"OCR batch returned {len(raw_results)} result(s) for {len(crops)} crop variant(s)"
            )
        outputs: list[list[tuple[str, float]]] = []
        for raw_result in raw_results:
            candidates: list[tuple[str, float]] = []
            self.collect_candidates(raw_result, candidates)
            outputs.append(candidates)
        return outputs

    def _append_candidates(
        self,
        output: list[OCRCandidate],
        crop: np.ndarray,
        source: str,
    ) -> list[tuple[str, float]]:
        predictions = self._predict_single_crop(crop)
        output.extend(
            OCRCandidate(text.strip(), float(confidence), source)
            for text, confidence in predictions
            if text and text.strip()
        )
        return predictions

    def _append_variant_batch(
        self,
        output: list[OCRCandidate],
        variants: list[tuple[str, np.ndarray]],
    ) -> list[list[tuple[str, float]]]:
        predictions_by_variant = self._predict_crops([crop for _, crop in variants])
        for (source, _), predictions in zip(variants, predictions_by_variant, strict=True):
            output.extend(
                OCRCandidate(text.strip(), float(confidence), source)
                for text, confidence in predictions
                if text and text.strip()
            )
        return predictions_by_variant

    @staticmethod
    def _clahe(crop: np.ndarray) -> np.ndarray:
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        enhanced = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
        return cv2.cvtColor(enhanced, cv2.COLOR_GRAY2BGR)

    @staticmethod
    def _sharpen(crop: np.ndarray) -> np.ndarray:
        blurred = cv2.GaussianBlur(crop, (0, 0), 1.0)
        return cv2.addWeighted(crop, 1.5, blurred, -0.5, 0)

    def recognize(self, crop: np.ndarray) -> OCRReadResult:
        if crop is None or getattr(crop, "size", 0) == 0:
            return OCRReadResult(None, None, 0.0)
        self.ensure_loaded()
        h, w = crop.shape[:2]
        candidates: list[OCRCandidate] = []
        full_predictions: list[tuple[str, float]] = []
        tight_height = max(1, int(h * 0.62))

        def repeated(result: OCRReadResult) -> bool:
            return (
                bool(result.normalized_text)
                and sum(
                    normalize_plate(candidate.raw_text) == result.normalized_text
                    for candidate in candidates
                )
                >= 2
            )

        def is_clean(result: OCRReadResult) -> bool:
            return bool(result.normalized_text) and not _has_malformed_serial_dot(result.raw_text)

        def append_splits(specs: list[tuple[str, np.ndarray, float, float]]) -> None:
            variants: list[tuple[str, np.ndarray]] = []
            for source, variant, top_end, bottom_start in specs:
                top = variant[0 : max(1, int(h * top_end)), :]
                bottom = variant[min(h - 1, int(h * bottom_start)) : h, :]
                variants.append((f"{source}:top", top))
                variants.append((f"{source}:bottom", bottom))
            predictions = self._append_variant_batch(candidates, variants)
            for idx, (source, _, _, _) in enumerate(specs):
                top_predictions = predictions[idx * 2]
                bottom_predictions = predictions[idx * 2 + 1]
                if top_predictions and bottom_predictions:
                    top_text, top_confidence = max(top_predictions, key=lambda item: item[1])
                    bottom_text, bottom_confidence = max(
                        bottom_predictions, key=lambda item: item[1]
                    )
                    if _is_valid_two_row_pair(top_text, bottom_text):
                        candidates.append(
                            OCRCandidate(
                                f"{top_text.strip()} {bottom_text.strip()}",
                                (float(top_confidence) + float(bottom_confidence)) / 2.0,
                                f"{source}:combined",
                            )
                        )

        ratio = w / h if h > 0 else 0.0
        if h >= 20 and ratio < 0.9:
            # Very tall detector boxes are strongly oblique two-row plates in
            # the current camera domain. Contrast enhancement is both more
            # accurate and avoids spending two OCR calls on unusable raw rows.
            enhanced = self._clahe(crop)
            append_splits([("clahe", enhanced, 0.59, 0.45)])
            selected = select_plate_candidate(candidates)
            if is_clean(selected):
                return selected
            append_splits([("original", crop, 0.59, 0.45), ("clahe", enhanced, 0.52, 0.48)])
        elif h >= 20 and ratio <= 1.5:
            # Standard square two-row plates (motorbikes and legacy square car plates):
            # batch clean 0.52/0.48 splits on original + CLAHE together so one misread
            # row cannot short-circuit before contrast enhancement votes.
            enhanced = self._clahe(crop)
            append_splits([("original", crop, 0.52, 0.48), ("clahe", enhanced, 0.52, 0.48)])
            selected = select_plate_candidate(candidates)
            if is_clean(selected) and repeated(selected):
                return selected
            # Fallback to sharpened tiebreaker + wider overlapping splits for tilted plates.
            sharpened = self._sharpen(crop)
            append_splits(
                [
                    ("sharp", sharpened, 0.52, 0.48),
                    ("original", crop, 0.59, 0.45),
                    ("clahe", enhanced, 0.59, 0.45),
                ]
            )
        elif h >= 20 and ratio <= 2.2:
            # Short, wide boxes can be either distant one-row plates with vertical
            # padding OR modern Vietnamese two-row car plates (330x165mm, ratio ~1.6-2.0).
            self._append_variant_batch(
                candidates,
                [
                    ("original:top", crop[: max(1, int(h * 0.59)), :]),
                    ("original:tight", crop[:tight_height, :]),
                ],
            )
            selected = select_plate_candidate(candidates)
            if is_clean(selected) and (selected.confidence >= 0.85 or repeated(selected)):
                return selected
            enhanced = self._clahe(crop)
            if selected.normalized_text:
                self._append_candidates(candidates, enhanced[:tight_height, :], "clahe:tight")
            else:
                append_splits([("original", crop, 0.52, 0.48), ("clahe", enhanced, 0.52, 0.48)])
                selected = select_plate_candidate(candidates)
                if not (is_clean(selected) and repeated(selected)):
                    sharpened = self._sharpen(crop)
                    append_splits(
                        [
                            ("sharp", sharpened, 0.52, 0.48),
                            ("original", crop, 0.59, 0.45),
                            ("clahe", enhanced, 0.59, 0.45),
                        ]
                    )
        else:
            # Standard one-row plate: compare the full detector box with a
            # tighter crop, then pay for CLAHE only when they disagree.
            full_predictions, _ = self._append_variant_batch(
                candidates,
                [("original", crop), ("original:tight", crop[:tight_height, :])],
            )
            selected = select_plate_candidate(candidates)
            if is_clean(selected) and repeated(selected):
                return selected
            enhanced = self._clahe(crop)
            self._append_candidates(candidates, enhanced[:tight_height, :], "clahe:tight")

        selected = select_plate_candidate(candidates)
        if selected.normalized_text:
            return selected

        if not full_predictions:
            full_predictions = self._append_candidates(candidates, crop, "original:fallback")
        if not full_predictions:
            return OCRReadResult(None, None, 0.0)
        selected = select_plate_candidate(candidates)
        if selected.normalized_text:
            return selected
        raw_text, confidence = max(full_predictions, key=lambda item: item[1])
        return OCRReadResult(
            raw_text,
            None,
            max(0.0, min(1.0, float(confidence))),
        )
