import { t as translate } from "../../lib/i18n"
import { Breadcrumb } from '../../components/ui/Breadcrumb.tsx'
import { can, type Permission } from '../../lib/permissions.ts'
import { useAuth } from '../auth/AuthContext.tsx'

export function HelpPage() {
  const { user } = useAuth()
  const sections: { title: string; body: React.ReactNode; permission?: Permission }[] = [
    {
      title: 'Vai trò',
      body: <ul style={{ margin: 0, paddingLeft: 18 }}>
        <li><b>SYSTEM_ADMIN</b> · {translate("Quản trị toàn hệ thống, tòa nhà, tài khoản, phân quyền, báo cáo và chẩn đoán ALPR (không vận hành trạm).")}</li>
        <li><b>BUILDING_ADMIN</b> · {translate("Quản lý làn, nhân viên, biểu phí, vé và giám sát hoạt động trong tòa nhà.")}</li>
        <li><b>OPERATOR</b> · {translate("Nhận diện biển số, xử lý xe vào và ra, xem lịch sử và thông tin làn.")}</li>
        <li><b>ACCOUNTANT</b> · {translate("Xem doanh thu, lịch sử đỗ xe và nhật ký phục vụ đối soát trong tòa nhà.")}</li>
      </ul>,
    },
    {
      title: 'Trạm quét',
      permission: 'station.use',
      body: <p>{translate("Chọn làn và tải ảnh JPEG/PNG hoặc video MP4. Kiểm tra kết quả nhận diện trước khi xác nhận, hoặc nhập biển số khi cần.")}</p>,
    },
    {
      title: 'ALPR Test Lab',
      permission: 'alpr.test',
      body: <p>{translate("Chọn ảnh và làn, rồi chạy nhận diện ở chế độ xem trước để chẩn đoán mô hình ALPR (không ghi vào lịch sử vận hành).")}</p>,
    },
    {
      title: 'Sự cố',
      body: <p>{can(user, 'errors.read')
        ? translate("Mở Error Center và dùng mã hỗ trợ của bản ghi để tra cứu lỗi.")
        : translate("Gửi mã hỗ trợ hiển thị cùng lỗi cho quản trị viên để tra cứu.")}</p>,
    },
  ]
  return (
    <div className="utility-page">
      <Breadcrumb items={[{ label: translate("Trợ giúp") }]} />
      <section className="utility-hero utility-hero--forest">
        <div className="utility-hero-copy">
          <span className="utility-kicker">Guide · VisionPark</span>
          <h1>{translate("Trợ giúp")}</h1>
          <p>{translate("Hướng dẫn theo vai trò và cách tra cứu sự cố.")}</p>
        </div>
      </section>
      {sections.filter((section) => !section.permission || can(user, section.permission)).map((s) => (
        <section key={s.title} className="utility-panel help-panel">
          <h3>{translate(s.title)}</h3>
          <div className="help-panel-body">{s.body}</div>
        </section>
      ))}
    </div>
  )
}
