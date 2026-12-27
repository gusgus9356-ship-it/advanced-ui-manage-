import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 학생 답안 제출 시 선생님에게 텔레그램 알림을 보낸다.
 *
 * - TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 중 하나라도 없으면 조용히 건너뛴다.
 * - 알림 실패(조회·네트워크·타임아웃)는 절대 제출 실패로 이어지지 않는다.
 * - 토큰은 URL에만 쓰고 로그에 남기지 않는다.
 */

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

function formatKst(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(valid);
}

export async function notifyTelegramSubmission(args: {
  db: SupabaseClient;
  studentId: number;
  examTitle: string;
  score: number;
  maxScore: number;
  needsReview: boolean;
  submittedAt?: string | null;
  isResubmit?: boolean;
}): Promise<{ configured: boolean; ok: boolean; status: number | null }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return { configured: false, ok: false, status: null };

  try {
    let studentLabel = "학생";
    try {
      const { data } = await args.db
        .from("students")
        .select("name,school")
        .eq("id", args.studentId)
        .maybeSingle();
      if (data?.name) {
        studentLabel = data.school ? `${data.name} (${data.school})` : String(data.name);
      }
    } catch {
      // 이름 조회 실패 시에도 알림 자체는 보낸다.
    }

    const text = [
      args.isResubmit ? "📝 답안 재제출 알림" : "📝 답안 제출 알림",
      `${studentLabel} 학생이 「${args.examTitle}」 회차를 ${args.isResubmit ? "수정해서 다시 제출" : "제출"}했어요.`,
      `점수: ${args.score} / ${args.maxScore}점`,
      args.needsReview ? "서답 확인 대기: 있음" : "서답 확인 대기: 없음",
      `제출 시각: ${formatKst(args.submittedAt ?? new Date())} (KST)`,
    ].join("\n");

    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(`텔레그램 알림 발송 실패 (status ${res.status})`);
    }
    return { configured: true, ok: res.ok, status: res.status };
  } catch {
    console.error("텔레그램 알림 발송 실패");
    return { configured: true, ok: false, status: null };
  }
}
