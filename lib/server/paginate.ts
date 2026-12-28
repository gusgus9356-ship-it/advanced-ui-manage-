import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase(PostgREST)는 한 번의 select로 최대 1000행까지만 돌려준다.
 * 전체 조회가 필요한 곳은 range 루프로 끝까지 읽어야 데이터가 잘리지 않는다.
 * 페이지 순서를 안정시키려면 호출 쪽 쿼리에 결정적인 order(id 등)를 걸어야 한다.
 */

export const PAGE_SIZE = 1000;

interface PageResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

/** range(from, to) 쿼리를 페이지 단위로 반복 실행해 전체 행을 모은다. 오류는 던진다. */
export async function fetchAllPages<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${label} 조회 실패: ${error.message}`);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

export interface SelectAllOptions {
  /** 정렬 기준. 마지막에 id를 보조 정렬로 붙여 페이지 경계가 흔들리지 않게 한다. */
  order?: { column: string; ascending: boolean }[];
  /** 페이지 경계 보조 정렬 컬럼. id가 없는 테이블은 null로 끈다. 기본 "id". */
  tiebreakColumn?: string | null;
  /** eq/in/is 같은 필터를 거는 콜백. 쿼리 빌더를 받아 돌려줘야 한다. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apply?: (query: any) => any;
}

/** 테이블 전체(또는 필터 적용 범위)를 페이지네이션으로 읽는다. 오류는 던진다. */
export async function selectAllRows(
  db: SupabaseClient,
  table: string,
  columns: string,
  options: SelectAllOptions = {},
): Promise<Record<string, unknown>[]> {
  return fetchAllPages<Record<string, unknown>>(table, (from, to) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let query: any = db.from(table).select(columns);
    if (options.apply) query = options.apply(query);
    const orders = options.order ?? [];
    for (const order of orders) query = query.order(order.column, { ascending: order.ascending });
    const tiebreak = options.tiebreakColumn === undefined ? "id" : options.tiebreakColumn;
    if (tiebreak && !orders.some((order) => order.column === tiebreak)) {
      query = query.order(tiebreak, { ascending: true });
    }
    return query.range(from, to);
  });
}
