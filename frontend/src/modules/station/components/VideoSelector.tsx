import { t as translate } from "../../../lib/i18n"
type Props = {
  onVideoSelected: (file: File, url: string) => void;
  fileName?: string;
  disabled?: boolean;
};
export default function VideoSelector({
  onVideoSelected,
  fileName = "",
  disabled = false
}: Props) {
  return <div className="field scan-control-group scan-file-field">
    <span className="scan-field-label">Video MP4</span>
    <label className={`scan-file-picker${disabled ? " is-disabled" : ""}`} htmlFor="video-file">
      <input id="video-file" className="scan-file-input-hidden" aria-label="Video MP4" type="file" accept="video/mp4,.mp4" disabled={disabled} onChange={event => {
        const file = event.target.files?.[0];
        if (!file) return;
        const valid = file.type === "video/mp4" || file.name.toLowerCase().endsWith(".mp4");
        if (!valid) {
          window.alert(translate("File không hợp lệ. Vui lòng chọn video MP4."));
          event.target.value = "";
          return;
        }
        onVideoSelected(file, URL.createObjectURL(file));
      }} />
      <span className="scan-file-btn">{translate("Chọn video")}</span>
      <span className={`scan-file-label${fileName ? "" : " is-placeholder"}`} title={fileName || undefined}>
        {fileName || translate("Chưa chọn video MP4")}
      </span>
    </label>
  </div>;
}
