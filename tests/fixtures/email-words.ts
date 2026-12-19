/**
 * What ShyDesk's emails say in each language beside English (shyden-labs/shydesk#363), `{p}` being the
 * product: written out here, not taken from the code, so a changed line fails. Each was read back by
 * Google Cloud Translation; the table is on the ticket.
 */
export const EMAIL_LANGUAGES = ['id', 'th', 'vi', 'zh'] as const;

const LINES = {
  id: {
    subject: 'Permintaan dukungan {p} Anda',
    support: 'Dukungan {p}',
    view: 'Permintaan dukungan Anda dapat dilihat di sini:',
    testSite:
      'Terima kasih telah mencoba versi pengujian {p}. Pesan Anda telah berhasil diterima. Permintaan dari versi resmi {p} selalu dijawab lebih dulu, jadi pesan dari versi pengujian tidak memiliki waktu balasan yang pasti dan mungkin tidak selalu dibalas. Setiap laporan tetap membantu membuat {p} lebih baik.',
  },
  th: {
    subject: 'คำขอความช่วยเหลือ {p} ของคุณ',
    support: 'ความช่วยเหลือ {p}',
    view: 'ดูคำขอความช่วยเหลือของคุณได้ที่นี่:',
    testSite:
      'ขอบคุณที่ลองใช้ {p} เวอร์ชันทดสอบ ข้อความของคุณส่งถึงเรียบร้อยแล้ว คำขอจาก {p} เวอร์ชันจริงจะได้รับการตอบก่อนเสมอ ดังนั้นข้อความจากเวอร์ชันทดสอบจึงไม่มีกำหนดเวลาตอบที่แน่นอน และอาจไม่ได้รับคำตอบทุกครั้ง ทุกรายงานมีส่วนช่วยให้ {p} ดียิ่งขึ้น',
  },
  vi: {
    subject: 'Yêu cầu hỗ trợ {p} mà bạn đã gửi',
    support: 'Hỗ trợ {p}',
    view: 'Bạn có thể xem yêu cầu hỗ trợ của mình tại đây:',
    testSite:
      'Cảm ơn bạn đã dùng thử phiên bản thử nghiệm của {p}. Tin nhắn của bạn đã được gửi đến an toàn. Yêu cầu từ phiên bản chính thức của {p} luôn được trả lời trước, nên tin nhắn từ phiên bản thử nghiệm không có thời gian trả lời cố định và có thể không phải lúc nào cũng được trả lời. Mỗi báo cáo vẫn giúp {p} tốt hơn.',
  },
  zh: {
    subject: '您的 {p} 支持请求',
    support: '{p} 支持',
    view: '您可以在此处查看您的支持请求：',
    testSite:
      '感谢您试用 {p} 的测试版。您的消息已安全送达。来自 {p} 正式版的请求始终优先回复，因此来自测试版的消息没有固定的回复时间，也可能不会每条都得到回复。每一份报告仍然有助于让 {p} 变得更好。',
  },
};

/** The lines in `language` for a product named `name`. */
export function emailIn(language: (typeof EMAIL_LANGUAGES)[number], name: string): (typeof LINES)['id'] {
  const { subject, support, view, testSite } = LINES[language];
  const of = (line: string) => line.replaceAll('{p}', name);
  return { subject: of(subject), support: of(support), view, testSite: of(testSite) };
}
