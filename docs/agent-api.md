# Muse / Agent REST API

Muse 같은 클라우드 에이전트가 **단일 Bearer API 키**로 가계부를 읽고 쓰기 위한 Supabase Edge Function입니다.

- 공개 HTTPS 주소: `https://<PROJECT_REF>.supabase.co/functions/v1/agent-api`
  - 이 작업 공간의 프로젝트: `https://vetwwxmujaiwwwpjurpr.supabase.co/functions/v1/agent-api`
- 인증: `Authorization: Bearer <AGENT_API_KEY>` (키 1개)
- 데이터 저장소: 기존 Supabase 프로젝트의 `public.transactions` 확장 + `balance_snapshots`, `recurring_expenses`, `ledger_categories`, `ledger_history`
- 새 secret key(`sb_secret_...`) 또는 legacy `service_role` 키는 Edge Function Secret에만 두고 앱/프런트엔드/Muse에 절대 노출하지 않습니다.
- 직접 배포 순서는 [`docs/deploy-agent-api.md`](deploy-agent-api.md)를 참고하세요.

## 1. 적용 순서

### 1-1. 기존 스키마

Supabase Dashboard → SQL Editor에서 `supabase/schema.sql`을 먼저 실행합니다.  
이미 앱을 사용 중이라면 실행하지 않아도 됩니다.

### 1-2. API용 스키마

같은 SQL Editor에서 `supabase/agent-api.sql` 전체를 실행합니다.

이 파일이 하는 일:

- `transactions`에 시트 호환 컬럼 추가
  - `category_major` (거래유형: 수입/생활비/투자납입/…)
  - `category_minor` (분류: 급여/주거/마트/…)
  - `category_group` (집계 위치: 수입/생활비/…/집계 제외)
  - `correction` (보정), `effective_amount` (금액+보정, generated)
  - `payment_method`, `note`
  - `status` (`active`/`canceled`), `canceled_at`, `cancel_reason`
  - `source`, `created_by`, `updated_by`
- 기존 거래를 `생활비`/앱 카테고리 기준으로 백필
- `ledger_categories` 45개 분류 시드
- `balance_snapshots` (잔액관리 B~G)
- `recurring_expenses` (반복거래/고정지출)
- `ledger_history` (거래·잔액 변경 이력)
- 거래/잔액 변경 시 자동 이력 트리거
- 기존 `replace_household_state` RPC를 **하드 삭제 대신 소프트 취소** 방식으로 변경
- RLS/권한 설정

### 1-3. Edge Function Secret

Supabase Dashboard → Project Settings → Edge Functions → Secrets에서 다음을 추가합니다.

| 이름 | 필수 | 설명 |
|---|---|---|
| `AGENT_API_KEY` | 필수 | Muse가 보낼 긴 랜덤 문자열 |
| `AGENT_HOUSEHOLD_ID` | 선택 | 가구 UUID. 가구가 1개면 생략 가능 |

`SUPABASE_URL`과 `SUPABASE_SECRET_KEYS`는 Supabase Edge Function 런타임에서 자동 제공됩니다. 코드는 `SUPABASE_SECRET_KEYS` JSON의 `default` 키를 사용하고, legacy `SUPABASE_SERVICE_ROLE_KEY`는 fallback입니다.

API 키 생성 예시(PowerShell):

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```

이 작업 공간에는 이미 `.env.agent`에 `AGENT_API_KEY`, `SUPABASE_PROJECT_REF`, `SUPABASE_URL`이 들어 있습니다. 키를 화면에 출력하지 말고 Secret 설정에만 사용하세요.

CLI로 Secret을 넣으려면:

```powershell
$env:SUPABASE_ACCESS_TOKEN = Get-Content .supabase-token -Raw
npx --yes supabase@latest secrets set AGENT_API_KEY="<.env.agent의 AGENT_API_KEY>" --project-ref <PROJECT_REF>
```

### 1-4. 배포

```powershell
npx --yes supabase@latest login
npx --yes supabase@latest functions deploy agent-api --no-verify-jwt --project-ref <PROJECT_REF>
```

`supabase/config.toml`에 `verify_jwt = false`가 들어 있어 `--no-verify-jwt`를 생략해도 됩니다. 이 플래그는 Supabase JWT 대신 **우리 Bearer API 키**로 인증하기 위해 필요합니다.

가구가 2개 이상이면 `AGENT_HOUSEHOLD_ID`도 설정합니다. SQL Editor에서 확인:

```sql
select id, name, created_at from public.households order by created_at;
```

```powershell
npx --yes supabase@latest secrets set AGENT_HOUSEHOLD_ID="<가구 UUID>" --project-ref <PROJECT_REF>
```

배포 후 확인:

```powershell
curl.exe https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/health
```

```json
{"ok":true,"service":"ssen-ledger-agent-api","version":"1.0","time":"..."}
```

## 2. 공통 응답 형식

성공:

```json
{ "data": { } }
```

목록:

```json
{
  "data": [],
  "pagination": { "limit": 100, "offset": 0, "total": 10, "hasMore": false }
}
```

검증 실패:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "입력값을 확인해 주세요.",
    "fields": {
      "date": "YYYY-MM-DD 형식이어야 합니다.",
      "amount": "정수여야 합니다."
    }
  }
}
```

인증 실패는 `401 UNAUTHORIZED`, 없는 리소스는 `404 NOT_FOUND`, 중복 ID는 `409 CONFLICT`입니다.

## 3. 거래(Transaction)

### 필드

| API 필드 | 시트 열 | 설명 |
|---|---|---|
| `id` | — | 고정 UUID. POST 시 생략하면 서버가 생성 |
| `date` | A | `YYYY-MM-DD` |
| `categoryMajor` | B | 거래유형. `type` 별칭 허용 |
| `categoryMinor` | C | 분류. `category`에 `대분류-소분류`로 한 번에 보내도 됨 |
| `amount` | D | 금액(원), 0 이상 정수 |
| `correction` | E | 보정(원), 정수. 기본 0 |
| `effectiveAmount` | F | 응답 전용. `amount + correction` |
| `merchant` | G | 사용처·계좌. `payee` 별칭 허용 |
| `memo` | H | 내용. `description` 별칭 허용 |
| `paymentMethod` | I | 결제수단 |
| `cardId` | — | 해당 가구의 카드 ID. `cardName` 별칭 허용 |
| `note` | J | 비고 |
| `status` | — | `active` / `canceled` |
| `fixedExpenseId` | — | 고정지출 템플릿에서 반영된 경우 해당 ID |
| `fixedExpenseMonth` | — | 고정지출 대상 월 (`YYYY-MM`) |
| `source` | — | 데이터 출처. `seed`는 샘플/테스트 데이터, `app`은 앱 입력, `muse`는 Agent API 입력 |
| `inputStatus` | K | 응답 전용. 현재는 `정상` |
| `reviewAlerts` | L | `검토: 미래 날짜`, `검토: 중복 후보` 배열 |

`cardName`에 카드 이름을 넣으면 서버가 해당 가구의 카드 ID로 자동 변환합니다. `cardId`에 카드 이름을 넣어도 됩니다.

### 카드 목록

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/cards" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

```json
{
  "data": [
    {
      "id": "mg-plus-s-hana",
      "name": "MG+ S 하나카드",
      "issuer": "하나카드 · MG새마을금고",
      "kind": "credit",
      "active": true
    }
  ]
}
```

카드 이름은 띄어쓰기·기호를 무시하고 비교하며, 정확히 일치하지 않아도 한 카드로만 식별되면 연결됩니다. 여러 카드와 겹치면 `400 VALIDATION_ERROR`와 후보 이름을 반환합니다.

### 생성

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "date": "2026-10-29",
    "categoryMajor": "생활비",
    "categoryMinor": "마트",
    "amount": 12900,
    "correction": 0,
    "merchant": "쿠팡",
    "memo": "생수 2박스",
    "paymentMethod": "신용카드",
    "cardName": "MG+S 하나카드",
    "note": "Muse 입력"
  }'
```

#### 실적용 상품권 / 총 지출 제외 결제 (상테크)

카드 실적은 채우고 가계부 총 지출에서는 제외할 결제는 `excludeFromSpend: true`를 지정하거나 `categoryMinor: "상품권"`을 지정합니다.

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "date": "2026-10-27",
    "categoryMajor": "생활비",
    "categoryMinor": "상품권",
    "amount": 50000,
    "merchant": "문화상품권",
    "paymentMethod": "체크카드",
    "cardName": "신한 나라사랑체크카드",
    "excludeFromSpend": true,
    "memo": "카드 실적 채움용"
  }'
```

- `excludeFromSpend: true` (또는 `categoryMinor: "상품권"`, 결제처/메모에 `문화상품권` 포함 시 자동 인식):
  - **카드 실적**: `card_id`에 연결되어 전월/당월 카드 실적에 100% 반영됩니다 (`excluded: false`).
  - **총 지출**: `category_group: "집계 제외"`로 기록되어 가계부 총 지출과 예산에서 빠집니다.
  - **가계부 리스트**: 숨겨지지 않고 `🎁 상품권` 카테고리 및 `지출 제외 · 실적 인정` 뱃지와 함께 그대로 표시됩니다.

`id`를 직접 지정할 때:

```json
{ "id": "6f1c2d3e-4a5b-4c6d-8e9f-0123456789ab", "...": "..." }
```

같은 `id`가 이미 있으면 `409`입니다.

### 목록/검색

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions?month=2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

쿼리 파라미터:

- `month=YYYY-MM`
- `from=YYYY-MM-DD`, `to=YYYY-MM-DD`
- `categoryMajor=생활비` (별칭 `type`)
- `categoryMinor=마트`
- `status=active|canceled`
- `includeCanceled=true`
- `q=검색어` (사용처/내용)
- `limit` (기본 100, 최대 500), `offset`

### 단건 조회/수정

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

```bash
curl -X PATCH "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "amount": 13900, "memo": "가격 수정" }'
```

취소된 거래는 PATCH할 수 없습니다. 먼저 복구하세요.

### 취소/복구/이력

하드 삭제는 없습니다. `DELETE`도 소프트 취소로 동작합니다.

```bash
curl -X DELETE "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "reason": "중복 입력" }'
```

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>/cancel" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "reason": "중복 입력" }'
```

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>/restore" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/<ID>/history" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

## 4. 월말 잔액 스냅샷

`balance_snapshots`는 시트 `잔액관리`의 B~G를 그대로 저장합니다.

| API 필드 | 시트 | 의미 |
|---|---|---|
| `cashAccount` | B | 통장현금(원) |
| `securitiesKrw` | C | 증권원화예수금 |
| `foreignCashKrw` | D | 외화현금 원화환산 |
| `overdraftUsed` | E | 마통 사용잔액 |
| `familyLoan` | F | 가족차입 잔액 |
| `otherLoan` | G | 기타대출 잔액 |

응답에는 시트 규칙대로 계산한 값이 포함됩니다.

- `cashTotal` = B+C+D (6칸이 모두 숫자일 때만)
- `debtTotal` = E+F+G (6칸이 모두 숫자일 때만)
- `cashDelta`, `debtDelta` = 전월 대비 증감
- `inputStatus` = `미입력` / `잔액 6칸 입력` / `입력완료`

### 저장/수정

```bash
curl -X PUT "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/balance-snapshots/2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "cashAccount": 1000000,
    "securitiesKrw": 2000000,
    "foreignCashKrw": 0,
    "overdraftUsed": 0,
    "familyLoan": 0,
    "otherLoan": 0,
    "memo": "형식 예시"
  }'
```

`null` 또는 생략은 빈 칸으로 저장됩니다. 6칸 중 일부만 입력하면 `inputStatus`가 `잔액 6칸 입력`이 되고 합계는 `null`입니다.

### 조회

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/balance-snapshots/2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/balance-snapshots?from=2026-01&to=2026-12" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

## 5. 월 집계

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/aggregates/monthly?month=2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

응답 예시(형식 예시이며 실제 금액이 아닙니다):

```json
{
  "data": {
    "month": "YYYY-MM",
    "income": 1000000,
    "livingExpense": 650000,
    "livingSurplus": 350000,
    "investmentContribution": 150000,
    "investmentWithdrawal": 0,
    "loanBorrowing": 0,
    "principalRepayment": 100000,
    "distributionBalance": 100000,
    "transactionCount": 3,
    "reviewCount": 0,
    "byType": { "수입": 1000000, "생활비": 650000, "투자납입": 150000, "대출상환": 100000, "...": 0 },
    "byCategory": [ { "categoryMajor": "생활비", "categoryMinor": "주거", "categoryGroup": "생활비", "amount": 120000, "count": 1 } ],
    "topExpenses": [],
    "balance": null
  }
}
```

계산 규칙:

- `생활잉여 = 수입 - 생활비`
- `분배후잔액 = 생활잉여 - 투자납입 + 투자회수 + 대출차입 - 원금상환`
- `계좌이체`는 `집계 제외`
- 취소 거래 제외
- 미래 날짜/중복 후보는 **집계에는 포함**하고 `reviewCount`에만 반영 (시트와 동일)

카테고리별 집계만 필요하면:

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/aggregates/categories?month=2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

## 6. 고정지출

`recurring_expenses`의 고정지출 템플릿과, 해당 월에 실제 거래로 반영된 상태를 다룹니다.

**중요:** 템플릿은 실제 거래가 아니므로 반영 전에는 지출·카드 실적에 잡히지 않습니다. `apply`로 거래를 만들면 그때부터 일반 거래와 동일하게 카드 혜택·카테고리 집계에 반영됩니다.

`투자납입`으로 분류된 고정지출(예: IRP·연금)은 생활비 지출이 아니라 **저축**으로 집계됩니다. 앱에서는 `고정 저축`으로 표시하고, 홈 저축 목표의 `현금 저축`과 구분해 보여줍니다.

일반 저축 내역은 `categoryId: "savings"`로 저장합니다. 서버에는 `category_major = "투자납입"`, `category_minor = "예적금"`, `category_group = "투자납입"`, `excluded = true`, `card_id = null`로 정규화되며, 생활비 지출·카드 실적·혜택에는 포함되지 않습니다. 고정지출 템플릿의 카테고리를 `savings`로 지정하면 반영 거래도 같은 규칙을 따릅니다.

### 6-1. 목록

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses?month=2026-10" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

`includeInactive=true`를 붙이면 숨긴 템플릿도 함께 조회합니다.

```json
{
  "data": {
    "month": "2026-10",
    "total": 50000,
    "count": 1,
    "items": [
      {
        "id": "<fixed-expense-uuid>",
        "definitionId": "<fixed-expense-uuid>",
        "active": true,
        "name": "보험료",
        "amount": 50000,
        "dayOfMonth": 31,
        "dayLabel": "말일",
        "categoryMajor": "생활비",
        "categoryMinor": "보험료",
        "categoryGroup": "생활비",
        "categoryId": "etc",
        "cardId": null,
        "paymentMethod": "자동이체",
        "startMonth": "2026-10",
        "endMonth": null,
        "date": "2026-10-31",
        "candidateDate": "2026-10-31",
        "candidateStatus": "예정",
        "candidateTransactionId": null,
        "matchedTransactionId": null,
        "suggestedCandidates": [],
        "fixedExpenseMonth": null
      }
    ]
  }
}
```

`suggestedCandidates`는 아직 고정지출에 연결되지 않았지만 **예정일·금액이 같거나 같은 달 내 가맹점·금액이 일치하는** 활성 거래 목록입니다. `apply` 호출 시 `linkTransactionId`를 명시하지 않아도 같은 달 내 가맹점·금액이 일치하는 활성 미연결 거래가 있으면 자동으로 해당 거래에 연결합니다(`created: false`, `linked: true`). 각 항목은 `id`, `date`, `merchant`, `amount`, `categoryMajor`, `categoryMinor`, `linkHint`를 가집니다.

`candidateStatus`:

- `기록됨`: 해당 월에 `fixed_expense_id`+`fixed_expense_month`로 연결된 활성 거래가 있음 (`candidateTransactionId` 확인)
- `예정`: 후보일이 오늘(한국 시간) 이후
- `반영 후보`: 후보일이 지났지만 연결된 거래가 없음
- `기간·일자 확인`: 반영일이 올바르지 않음

`definitionId`는 `id`와 같은 템플릿 ID의 별칭입니다. `date`는 해당 월의 예정 반영일이고, `candidateDate`는 실제로 연결된 거래가 있으면 그 거래 날짜입니다. `matchedTransactionId`는 `candidateTransactionId`의 별칭입니다.

매칭 기준은 **`fixedExpenseId` + 대상 월**뿐입니다. 같은 날짜·금액의 거래가 있어도 연결 정보가 없으면 `기록됨`으로 판정하지 않고 `suggestedCandidates`에만 넣습니다.

`dayOfMonth: 31`은 그 달의 **말일**을 뜻합니다. 2월이면 28/29일, 4월이면 30일로 계산됩니다.

일괄 `materialize` 엔드포인트는 제공하지 않습니다. 앱은 사용자가 확인한 뒤 반영하는 흐름이며, 필요하면 `POST /v1/fixed-expenses/:id/apply`를 항목별로 호출하면 됩니다. `apply`는 같은 달에 중복 거래를 만들지 않고 기존 연결 거래를 갱신합니다.

### 6-2. 생성

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "보험료",
    "amount": 50000,
    "dayOfMonth": 31,
    "categoryMajor": "생활비",
    "categoryMinor": "보험료",
    "paymentMethod": "자동이체",
    "memo": "매월 자동이체",
    "startMonth": "2026-10"
  }'
```

- `name`은 필수이며 `merchant` 별칭도 허용합니다.
- `amount`는 0 이상 정수, `dayOfMonth`는 1~31입니다. `"last"` 또는 `"말일"`도 31로 처리합니다.
- `categoryMajor`/`categoryMinor`는 `ledger_categories`에 존재해야 합니다. 생략 시 `생활비`/`기타`입니다.
- `cardId` 또는 `cardName`을 지정할 수 있습니다. `paymentMethod`에 카드 이름을 넣어도 카드로 인식합니다.
- `startMonth`/`endMonth`는 `YYYY-MM`이며, 특정 기간에만 적용할 때 사용합니다.
- 생성된 `id`는 응답의 `data.id`로 확인합니다.

### 6-3. 조회·수정·숨기기

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY"

curl -X PATCH "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "amount": 50000, "dayOfMonth": 31 }'

curl -X DELETE "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

`DELETE`는 하드 삭제하지 않고 `active: false`로 숨깁니다. 이미 반영된 거래는 그대로 남습니다. 다시 사용하려면 `PATCH { "active": true }`를 보냅니다.

### 6-4. 실제 거래로 반영

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>/apply" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "month": "2026-10" }'
```

`apply`는 먼저 같은 달에 이미 연결된 활성 거래가 있는지 확인해 중복 생성을 막고(`created: false`), 아직 연결되지 않았다면 같은 달 내 **가맹점·금액이 일치하는 활성 미연결 거래**를 찾아(`status = 'active'`, `fixed_expense_id IS NULL`) 날짜와 무관하게 기존 거래의 날짜·금액·카드 정보를 유지한 채 `fixedExpenseId`/`fixedExpenseMonth`만 연결합니다(`created: false`, `linked: true`). 일치하는 미연결 거래가 없을 때만 고정지출 정의대로 새 거래를 생성합니다(`created: true`).

**기존 거래를 취소하지 않습니다.** 새 거래를 만들거나, 일치하는 기존 거래(또는 사용자가 고른 `linkTransactionId`)에 연결 정보만 붙입니다. 같은 날짜·금액이라는 이유로 다른 거래를 자동 취소·교체하지 않습니다.

특정 거래를 지정해 연결하려면 `linkTransactionId`를 보냅니다. 이때도 거래의 날짜·금액·가맹점·분류는 기존 값을 유지하고 `fixed_expense_id`/`fixed_expense_month`만 추가합니다. (일치하는 기존 거래가 있어도 강제로 새 거래를 만들고 싶을 때만 `forceNew: true`를 전달합니다.)

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>/apply" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "month": "2026-10", "linkTransactionId": "<transaction-uuid>" }'
```

`linkTransactionId`가 이미 다른 고정지출에 연결됐거나 취소된 거래면 `409 CONFLICT`를 반환합니다.

실제 결제일이 템플릿의 반영일과 다르면 `date`를 함께 보냅니다. 예를 들어 보험료가 10월 30일에 결제됐다면:

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>/apply" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "month": "2026-10", "date": "2026-10-30" }'
```

이미 반영된 달에 `date`·`amount`·`merchant`·`memo`·`note`·`cardId`·`paymentMethod`를 보내면 기존 거래를 **수정**합니다. 따라서 보험료 실제 결제일이 나중에 바뀌어도 같은 `apply` 호출로 날짜를 고칠 수 있습니다. 거래 ID를 직접 고치려면 `PATCH /v1/transactions/:id`를 사용해도 됩니다.

`apply` 응답의 거래에는 다음 필드가 추가됩니다.

- `fixedExpenseId`: 연결된 고정지출 ID
- `fixedExpenseMonth`: 대상 월 (`YYYY-MM`)
- `created`: 이번 호출에서 새로 만들었으면 `true`, 기존 거래를 반환/수정했으면 `false`
- `linked`: `linkTransactionId`로 기존 거래에 연결한 경우 `true`

### 6-5. 변경 이력

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/<ID>/history" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

`ledger_history`에 기록된 고정지출 템플릿 생성·수정·숨김 이력을 최신순으로 반환합니다.


## 7. 예산 (Budget)

가계부의 월 지출 예산, 월 수입, 저축 목표, 카테고리별 예산을 조회하고 수정합니다.

### 7-1. 조회

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/budget" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

**응답 예시**:

```json
{
  "ok": true,
  "data": {
    "monthlyBudget": 1600000,
    "monthlyIncome": 3400000,
    "monthlyGoal": 1500000,
    "totalCategoryBudget": 1600000,
    "categoryBudgets": {
      "food": 150000,
      "cafe": 60000,
      "mart": 120000,
      "delivery": 80000,
      "shopping": 150000,
      "simplepay": 100000,
      "transport": 160000,
      "fuel": 70000,
      "telecom": 60000,
      "subscription": 50000,
      "travel": 90000,
      "culture": 65000,
      "game": 50000,
      "medical": 150000,
      "insurance": 60000,
      "living": 80000,
      "education": 45000,
      "etc": 110000
    },
    "categories": [
      { "id": "food", "label": "식비", "emoji": "🍚", "budget": 150000 },
      { "id": "cafe", "label": "카페·간식", "emoji": "☕", "budget": 60000 },
      ...
    ]
  }
}
```

### 7-2. 부분 수정 (PATCH)

원하는 필드나 특정 카테고리 예산만 지정하여 갱신합니다. 지정되지 않은 기존 예산 값은 유지됩니다.

```bash
curl -X PATCH "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/budget" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "monthlyBudget": 1800000,
    "categoryBudgets": {
      "식비": 200000,
      "카페": 50000
    }
  }'
```

* **한글 라벨 지원**: `categoryBudgets` 객체에 영문 ID(`food`)뿐 아니라 한글 이름(`식비`, `카페·간식`, `마트`, `배달`, `교통`, `주유`, `통신` 등)을 그대로 전달할 수 있습니다. 서버에서 자동으로 표준 카테고리 ID로 정규화합니다.
* **필드 별칭 지원**: `monthlyBudget` 대신 `budget`, `monthlyIncome` 대신 `income`, `monthlyGoal` 대신 `goal`을 사용할 수 있습니다.

### 7-3. 일괄 교체 (PUT)

전체 예산 설정을 교체합니다. 지정되지 않은 카테고리는 0으로 초기화됩니다.

```bash
curl -X PUT "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/budget" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "monthlyBudget": 1600000,
    "monthlyIncome": 3400000,
    "monthlyGoal": 1500000,
    "categoryBudgets": {
      "food": 150000,
      "cafe": 60000,
      "mart": 120000,
      ...
    }
  }'
```


## 8. 메타/분류

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/meta" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

거래유형, 결제수단, 보유 카드 목록, 잔액 B~G 매핑, 45개 분류기준, 사용 가능한 엔드포인트를 반환합니다.

## 8-1. 시트 거래 이관

실제 거래 데이터가 담긴 JSON·스크립트는 저장소에 커밋하지 마세요. 로컬의 비공개 파일로 API에 입력하고, 이관 후에는 `.private/`처럼 Git에서 제외된 경로에 보관하거나 삭제합니다.

```powershell
$env:AGENT_API_URL = "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api"
$env:AGENT_API_KEY = "<AGENT_API_KEY>"
# 로컬의 비공개 이관 스크립트 실행
```

같은 고정 UUID로 다시 보내면 이미 입력된 건은 `409`로 건너뜁니다. 이관 후 `aggregates/monthly` 응답이 시트의 해당 월 합계와 일치하는지 확인합니다.

## 9. 검증 규칙

- `date`: `YYYY-MM-DD`이고 실제 존재하는 날짜
- `amount`: 0 이상 정수 (환불 행은 `amount: 0`, `correction: 음수`)
- `correction`: 정수
- `categoryMajor` + `categoryMinor`: `ledger_categories`에 존재하는 조합
- `paymentMethod`: 아래 중 하나 또는 `null`
  - `계좌이체`, `신용카드`, `체크카드`, `간편결제`, `현금`, `자동이체`, `기타`, `컬쳐랜드 문화상품권`
  - 카드 이름을 넣어도 서버가 카드로 인식해 `신용카드`/`체크카드`로 정규화합니다. 가능하면 `cardName`을 사용하세요.
  - 간편결제(카카오페이·네이버페이·카카오T 등)는 `간편결제`로 보내면 MG+ S 하나카드의 간편결제 혜택에 반영됩니다. `카카오T 간편결제`, `카카오페이`처럼 보내도 서버가 `간편결제`로 정규화합니다.
- `merchant` 200자, `memo`/`note` 500자 이하
- `id`: UUID (생략 시 서버 생성)
- `cardId`/`cardName`: 해당 가구의 카드 ID 또는 카드 이름. 이름은 공백·기호를 무시하고 비교하며, 여러 카드와 겹치면 거부

## 10. 보안

- `AGENT_API_KEY`는 길고 무작위한 값 1개만 사용합니다.
- 키는 Muse의 서버 측 Secret에 저장하고, 브라우저/공개 저장소에 넣지 않습니다.
- Edge Function은 `--no-verify-jwt`로 배포하지만, 모든 데이터 엔드포인트는 Bearer 키를 검사합니다.
- `SUPABASE_SECRET_KEYS`(자동 제공)와 legacy `SUPABASE_SERVICE_ROLE_KEY`는 Edge Function 런타임에만 존재합니다.
- RLS는 기존 앱 사용자에게 그대로 적용되고, API는 service role로 동작합니다.
- API 키가 유출되면 Supabase Secret에서 `AGENT_API_KEY`를 교체하고 재배포합니다.

## 11. 참고: 앱과의 관계

앱은 `생활비`, `투자납입`(저축), `대출상환`, `집계 제외` 거래를 목록에 표시하되, 생활비 지출 합계와 카드 혜택 계산에는 `생활비`만 반영하고 `대출상환`·`투자납입`·`집계 제외`는 지출 합계에서 제외합니다. API에는 수입/투자회수/대출차입/계좌이체까지 저장됩니다.

앱에서 거래를 삭제해도 실제 행은 지워지지 않고 `status='canceled'`로 남습니다. `ledger_history`에 변경 전/후 JSON이 기록됩니다.

앱의 일반 추가/수정/삭제는 해당 거래만 변경합니다. 앱의 **전체 비우기**와 JSON 가져오기는 앱이 표시하는 `생활비` 거래만 교체하며, API로 들어온 수입·투자·대출·계좌이체 거래는 취소하지 않습니다. API 거래가 참조하는 카드도 앱의 카드 교체 시 함부로 삭제되지 않습니다.

Google Sheet의 현재 데이터를 API로 옮길 때는 실제 거래 데이터를 로컬의 비공개 파일로 준비해 사용합니다. 시트의 `분류기준`은 이미 `ledger_categories`에 시드되어 있습니다. 거래 데이터가 담긴 파일은 저장소에 커밋하지 마세요.

## 12. Muse 카드 연결 규칙

- 사용자가 `MG+S 하나카드`, `꿀카드`처럼 카드 이름을 말하면 `GET /v1/cards`로 목록을 확인하고, 거래의 `cardName`에 카드 이름을 넣습니다. `cardId`나 `paymentMethod`에 이름을 넣어도 서버가 변환합니다.
- 카드 이름이 없으면 `cardId`/`cardName`을 비우고 `paymentMethod`만 보냅니다.
- 현금·계좌이체·자동이체는 카드와 연결하지 않습니다.
- 같은 이름이 여러 카드와 겹치면 API가 후보 목록과 함께 `400`을 반환하므로, 임의로 하나를 고르지 말고 사용자에게 확인합니다.

---

## 13. AI Agent (Muse) 특화 엔드포인트

대화형 AI 에이전트(Muse)가 가계부를 다룰 때 실시간 조언 및 자동화를 수행할 수 있도록 설계된 전용 고수준 API입니다.

### 13-1. 실시간 최적 카드 추천 (`POST /v1/cards/recommend`)

결제할 금액, 가맹점, 카테고리, 결제수단을 전달하면 **전월 실적 달성 여부, 카테고리/간편결제 할인율, 남은 월 통합 할인 한도, 카드 신규 이벤트 조건**을 종합 계산하여 가장 유리한 카드와 이유를 추천합니다.

#### 요청
```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/cards/recommend" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "amount": 25000,
    "merchant": "배달의민족",
    "category": "delivery",
    "paymentMethod": "간편결제"
  }'
```

- `amount` (필수): 결제 금액 (원)
- `merchant` (선택): 가맹점명 (생략 시 카테고리 기준 계산)
- `category` (선택): 영문 카테고리 ID (`food`, `cafe`, `mart`, `delivery`, `transport` 등) 또는 한글 라벨 (`배달`, `식비`, `카페`, `대중교통` 등). 생략 시 `merchant`에서 자동 유추
- `paymentMethod` (선택): 결제수단 (`간편결제`, `체크카드`, `신용카드` 등)
- `month` (선택): 기준 월 (`YYYY-MM`, 기본값: 현재 한국시간 당월)

#### 응답 예시
```json
{
  "data": {
    "month": "2026-11",
    "simulated": {
      "amount": 25000,
      "merchant": "배달의민족",
      "categoryId": "delivery",
      "categoryLabel": "배달",
      "paymentMethod": "간편결제"
    },
    "bestCard": {
      "id": "mg-plus-s-hana",
      "name": "MG+ S 하나카드",
      "gain": 2500,
      "eligible": true,
      "reason": "간편결제 10% · +2,500원",
      "effectiveRate": 0.1
    },
    "eventCard": {
      "id": "ibk-kpass-credit",
      "name": "IBK K-패스 카드",
      "gain": 0,
      "event": {
        "title": "신규 발급 캐시백 이벤트",
        "targetAmount": 200000,
        "deadline": "2026-12-31",
        "daysLeft": 50,
        "spentSoFar": 73300,
        "remainingAmount": 126700,
        "simplePayConditionMet": false,
        "isCompleted": false,
        "note": "간편결제 1만원 이상 1건 필수 포함"
      },
      "recommendation": "이 카드로 결제 시 이벤트 실적 25,000원이 추가 누적됩니다 (현재 73,300원 / 200,000원, D-50)."
    },
    "candidates": [ ... ],
    "summary": "MG+ S 하나카드 결제 시 간편결제 10% · +2,500원으로 가장 유리합니다. 다만 IBK K-패스 카드의 신규 발급 캐시백 이벤트 달성까지 126,700원 남았으므로 이벤트 채우기를 우선할 수도 있습니다."
  }
}
```

---

### 13-2. 카드별 실적·유예기간·이벤트 진행도 (`GET /v1/cards/status`)

보유한 모든 카드의 전월 실적 달성 여부, 당월 실적 누적액, 다음 달 실적 충족까지 남은 금액, 신규 발급 실적 유예 상태, 당월 할인/캐시백 혜택 수령액 및 남은 한도, 진행 중인 이벤트 현황(D-Day, 남은 금액, 조건 달성 여부)을 한눈에 조회합니다.

#### 요청
```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/cards/status?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

#### 응답 예시
```json
{
  "data": {
    "month": "2026-11",
    "summary": {
      "totalCards": 9,
      "cardsMeetingPerformance": 7,
      "totalBenefitSaved": 7263
    },
    "cards": [
      {
        "id": "ibk-kpass-credit",
        "name": "IBK K-패스 카드",
        "issuer": "IBK기업은행",
        "kind": "credit",
        "active": true,
        "minSpendForBenefits": 200000,
        "prevMonthSpend": 0,
        "currentMonthSpend": 73300,
        "performanceMet": true,
        "inGracePeriod": true,
        "toRequirement": 126700,
        "totalCap": 28200,
        "benefitUsed": 5864,
        "capLeft": 22336,
        "event": {
          "title": "신규 발급 캐시백 이벤트",
          "targetAmount": 200000,
          "deadline": "2026-12-31",
          "daysLeft": 50,
          "spentSoFar": 73300,
          "remainingAmount": 126700,
          "requireSimplePay": true,
          "simplePayConditionMet": false,
          "isCompleted": false,
          "note": "간편결제 1만원 이상 1건 필수 포함"
        }
      }
    ]
  }
}
```

---

### 13-3. 월 지출 페이스 및 권장 일일 예산 (`GET /v1/insights/pace`)

월 지출 경과율 대비 실제 지출 페이스를 진단하고, 월말 예상 지출액 및 남은 날짜 동안의 하루 권장 지출액을 계산합니다. 또한 예산 소진 속도가 비정상적으로 빠른 업종(급증 카테고리)을 자동으로 탐지합니다.

#### 요청
```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/insights/pace?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

#### 응답 예시
```json
{
  "data": {
    "month": "2026-11",
    "asOfDate": "2026-11-11",
    "days": {
      "total": 30,
      "elapsed": 11,
      "remaining": 19,
      "elapsedPercent": 36.7
    },
    "budget": {
      "monthlyBudget": 900000,
      "spentSoFar": 230185,
      "remainingBudget": 669815,
      "budgetUsedPercent": 25.6,
      "currentDailyAverage": 20926,
      "recommendedDailyBudget": 35253
    },
    "pace": {
      "ratio": 0.7,
      "projectedMonthEndSpend": 627777,
      "projectedDifference": -272223,
      "status": "excellent",
      "statusLabel": "매우 여유로움 🟢"
    },
    "surgeCategories": [
      {
        "categoryId": "shopping",
        "categoryMinor": "의복/미용",
        "budget": 35000,
        "spent": 29237,
        "budgetUsedPercent": 83.5,
        "paceRatio": 2.28,
        "status": "빠름"
      }
    ],
    "message": "11월 11일 기준 생활비 예산 900,000원 중 230,185원(25.6%)을 사용했습니다. 한 달의 36.7%가 지난 시점에 페이스는 0.7배로 [매우 여유로움 🟢] 상태입니다. 현재 추세 유지 시 월말 예상 지출은 627,777원(예산 대비 -272,223원)입니다. 남은 19일 동안 일일 권장 지출액은 35,253원입니다."
  }
}
```

---

### 13-4. 오늘 및 미기록 고정지출 알림 (`GET /v1/fixed-expenses/today`, `/pending`)

오늘(또는 지정일) 결제/출금 예정인 고정지출과, 예정일이 지났음에도 아직 가계부에 기록되지 않은 항목(미기록 의심 건)을 모아서 반환합니다.

#### 요청
```bash
# 오늘 출금 예정 및 미기록 항목 요약
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/today" \
  -H "Authorization: Bearer $AGENT_API_KEY"

# 이달의 모든 대기(미기록) 고정지출 목록
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/fixed-expenses/pending?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

#### 응답 예시
```json
{
  "data": {
    "date": "2026-11-11",
    "month": "2026-11",
    "summary": {
      "totalMonthlyFixed": 1231890,
      "recordedAmount": 0,
      "remainingAmount": 1231890,
      "dueTodayCount": 0,
      "dueTodayAmount": 0,
      "overdueCount": 0,
      "overdueAmount": 0,
      "upcomingCount": 6,
      "upcomingAmount": 1231890
    },
    "dueToday": [],
    "overdueUnrecorded": [],
    "upcomingThisMonth": [ ... ],
    "recordedThisMonth": [],
    "message": "오늘 결제 예정이거나 미기록된 고정지출이 없습니다. (남은 이달 예정: 6건, 1,231,890원)"
  }
}
```

---

### 13-5. 결제 알림 스마트 파싱 및 중복 검증 (`POST /v1/transactions/smart-parse`)

카드사 SMS, 앱 푸시 알림, 카카오톡 알림톡, 또는 일상 대화 텍스트(예: "오늘 배민에서 18500원 국민카드로 시켜먹었어")를 전송하면, 정규식과 사전 매핑을 통해 날짜·시간·금액·가맹점·카테고리·결제카드·결제수단을 자동 추출하고 **기존 등록된 거래와 중복 여부(동일 일자·동일 금액·유사 가맹점)**를 즉시 검증합니다.

#### 요청
```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/smart-parse" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "text": "[KB국민체크] 11/11 13:20 18,500원 배달의민족 승인"
  }'
```

#### 응답 예시 (신규 결제 건)
```json
{
  "data": {
    "raw": "[KB국민체크] 11/11 13:20 18,500원 배달의민족 승인",
    "parsed": {
      "date": "2026-11-11",
      "time": "13:20",
      "merchant": "배달의민족",
      "amount": 18500,
      "categoryId": "delivery",
      "categoryLabel": "배달",
      "type": "생활비",
      "cardId": "kb-bonus-check",
      "cardName": "KB국민 직장인보너스체크카드",
      "paymentMethod": "체크카드"
    },
    "isDuplicateCandidate": false,
    "duplicateCandidates": [],
    "confidence": "high"
  }
}
```

#### 응답 예시 (이미 등록된 중복 의심 건)
```json
{
  "data": {
    "raw": "11/11 1040원 쿠팡 결제",
    "parsed": {
      "date": "2026-11-11",
      "merchant": "쿠팡",
      "amount": 1040,
      "categoryId": "shopping",
      ...
    },
    "isDuplicateCandidate": true,
    "duplicateCandidates": [
      {
        "id": "25e2dbca-7f39-4dbc-9a9a-51d28868713b",
        "date": "2026-11-11",
        "merchant": "쿠팡",
        "amount": 1040,
        "paymentMethod": "간편결제",
        "createdAt": "2026-11-11T01:50:09.535365+00:00"
      }
    ],
    "confidence": "high"
  }
}
```
MUSE는 `isDuplicateCandidate: true`인 경우 "동일한 날짜에 같은 금액(1,040원)의 쿠팡 결제 내역이 이미 존재합니다. 새로 등록하시겠습니까?"라고 사용자에게 확인 질문을 건넬 수 있습니다.

#### 1-Shot 모바일 알림 자동 등록 (`autoRecord: true`)
MUSE가 휴대폰 결제 문자나 푸시 알림을 수신했을 때 파싱과 등록을 **단 1회의 API 호출**로 완료할 수 있습니다.
중복 의심 건(`isDuplicateCandidate: true`)이 감지되면 자동으로 입력을 멈추고 `requiresConfirmation: true`를 반환하여 이중 입력을 방지합니다.

```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/transactions/smart-parse" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "text": "[신한체크] 11/11 15:10 메가커피 3,000원 일시불",
    "autoRecord": true,
    "memo": "MUSE 모바일 알림 자동 입력"
  }'
```

- **안전 자동 등록 완료 시 (`recorded: true`)**:
```json
{
  "data": {
    "raw": "[신한체크] 11/11 15:10 메가커피 3,000원 일시불",
    "parsed": { ... },
    "isDuplicateCandidate": false,
    "recorded": true,
    "requiresConfirmation": false,
    "createdTransaction": {
      "id": "f769ee03-...",
      "date": "2026-11-11",
      "merchant": "메가커피",
      "amount": 3000,
      "category": "생활비 - 카페",
      "categoryId": "cafe",
      "card": "신한 나라사랑체크카드",
      "paymentMethod": "체크카드"
    },
    "message": "신한 나라사랑체크카드 3,000원(메가커피) 결제가 카페·간식 카테고리에 성공적으로 등록되었습니다."
  }
}
```

- **중복 의심 거래 감지 시 안전 차단 (`recorded: false`, `requiresConfirmation: true`)**:
```json
{
  "data": {
    "isDuplicateCandidate": true,
    "recorded": false,
    "requiresConfirmation": true,
    "duplicateCandidates": [ ... ],
    "message": "오늘 동일한 금액(3,000원)의 거래 내역(메가커피)이 이미 존재합니다. 중복 입력을 방지하기 위해 자동 등록을 보류했습니다. (강제 등록: force: true)"
  }
}
```
MUSE는 `requiresConfirmation: true`일 때만 사용자에게 "동일한 결제 내역이 이미 있는데 추가할까요?"라고 묻고, 사용자가 승인하면 `"force": true`를 전달하여 등록할 수 있습니다.

---

## 15. MUSE 피드백 반영 핵심 강화 엔드포인트

MUSE(AI Agent)의 실제 사용 경험과 피드백을 바탕으로 추가/강화된 핵심 API입니다.

### 15-1. 올인원 대시보드 요약 (`GET /v1/dashboard?month=YYYY-MM`)
기존에 `budget`, `cards/status`, `pace`, `fixed-expenses/pending`, `insights/attention`, `giftcards/unredeemed`를 각각 따로 호출하던 것을 **단 1회의 호출**로 통합하여 토큰 소모와 왕복 지연시간을 획기적으로 줄였습니다.

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/dashboard?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

#### 응답 주요 구조
```json
{
  "data": {
    "month": "2026-11",
    "today": "2026-11-11",
    "budget": {
      "monthlyIncome": 2800000,
      "monthlyBudget": 900000,
      "monthlyGoal": 1900000,
      "spent": 230185,
      "remaining": 669815,
      "budgetUsedPercent": 25.6,
      "projectedMonthEndSpend": 627777,
      "status": "excellent",
      "recommendedDailyBudget": 35253
    },
    "cards": {
      "summary": {
        "totalCards": 9,
        "cardsMeetingPerformance": 7,
        "cardsProjectedMeetingPerformance": 3,
        "totalBenefitSaved": 7263
      },
      "list": [
        {
          "id": "mg-plus-s-hana",
          "name": "MG+ S 하나카드",
          "minSpendForBenefits": 300000,
          "currentSpend": 13482,
          "pendingFixedSpend": 7300,
          "projectedSpend": 20782,
          "projectedToRequirement": 279218,
          "projectedPerformanceMet": false,
          "pendingFixedExpenses": [
            { "name": "제미나이 프로", "amount": 7300, "dayOfMonth": 24 }
          ]
        }
      ]
    },
    "fixedExpenses": {
      "totalMonthlyFixed": 663470,
      "recordedAmount": 599900,
      "remainingAmount": 63570,
      "dueTodayCount": 0,
      "overdueCount": 0,
      "upcomingCount": 2,
      "upcomingAmount": 63570
    },
    "pace": {
      "daysElapsed": 11,
      "daysTotal": 30,
      "daysRemaining": 19,
      "dayProgressRatio": 0.37,
      "surgeCategories": [],
      "message": "현재 지출 페이스가 매우 안정적입니다. 일일 권장 지출은 35,253원입니다."
    },
    "giftCards": {
      "unredeemedCount": 9,
      "unredeemedAmount": 559400
    },
    "attention": {
      "attentionCount": 11,
      "urgent": false,
      "brief": "현재 신경 써야 할 항목이 11건 있습니다: 실적 달성 필요 카드: ... / 예산 주의: ... / 미현금화 상품권 9건(559,400원)."
    }
  }
}
```

---

### 15-2. "지금 신경 써야 할 것" 브리프 (`GET /v1/insights/attention?month=YYYY-MM`)
대화 시작 시나 현황 브리핑 시 바로 읽어줄 수 있는 **자연어 한 줄 요약(`brief`)**과 함께 오늘 결제 예정 고정지출, 미기록 고정지출, 실적 미달 위험 카드, 예산 초과 카테고리, 미현금화 상품권을 한 번에 제공합니다.

```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/insights/attention?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```

- `data.brief`: 즉시 사용자에게 말해줄 수 있는 자연어 브리프
- `data.urgent`: 당일 또는 연체된 고정지출이 있을 때 `true`
- `data.fixedExpenses`: 오늘/미기록 고정지출 목록
- `data.cards.atRiskCards`: 실적 미달 위기 카드 목록 (남은 필요 금액 및 예정 고정지출 포함)
- `data.budget.surgeCategories`: 예산 속도 초과 카테고리 목록
- `data.giftCards`: 미현금화 상품권 건수 및 총액

---

### 15-3. 카드 실적 "고정지출 예정분 포함 예상 합계" (`GET /v1/cards/status`)
기존에는 실제 확정 거래액(`currentMonthSpend`)만 나와서, 에이전트나 사용자가 아직 결제일이 도래하지 않은 고정지출(예: MG+ S 하나카드의 제미나이 프로 7,300원, 보험료 56,270원 등)을 일일이 암산해야 했습니다.

이제 `GET /v1/cards/status` 응답의 각 카드 객체에 다음 예측 필드가 기본 제공됩니다:
- `pendingFixedExpensesSpend`: 이번 달 아직 청구되지 않은 고정/정기지출 합계
- `projectedMonthEndSpend`: `currentMonthSpend + pendingFixedExpensesSpend` (예상 월말 실적)
- `projectedToRequirement`: 목표 실적까지 실제로 더 써야 하는 남은 금액
- `projectedPerformanceMet`: 예정 고정/정기지출 반영 시 실적 충족 여부
- `pendingFixedExpenses`: 해당 카드로 결제 예정인 고정/정기지출 상세 목록

#### 변동 정기지출 (`isVariable: true`) 지원
보험료나 관리비, 통신비처럼 **매월 결제 금액이 조금씩 달라지는 정기 지출**도 예상 실적에 반영할 수 있습니다.
- `POST /v1/fixed-expenses` 호출 시 `"isVariable": true`를 전달하면 내부적으로 `[variable]` 태그가 보관되며 `isVariable: true`로 반환됩니다.
- 입력된 `amount`는 **"예상 결제액"**으로 작동하여 카드의 `projectedSpend` 및 `projectedToRequirement`에 즉시 산입됩니다.
  - 예: MG+ S 하나카드에 DB손해보험(예상 56,270원, 매월 26일)을 등록하면, 목표 300,000원에서 실제지출(13,482원) + 제미나이(7,300원) + 보험료(56,270원)가 모두 차감되어 **남은 필요 금액이 정확히 222,948원**으로 예측 계산됩니다.
- 결제일 전후(±4일)에 실제 청구 거래가 들어오면 금액이 예상치와 정확히 일치하지 않아도(±35% 범위 내) **자동으로 후보(`suggestedCandidates`)로 매칭**되어 `apply`로 간편하게 연결 등록할 수 있습니다.

---

### 15-4. `POST /v1/transactions` 중복 거래 경고 (409 Conflict)
사용자가 메인 채팅과 가계부 전용 채팅 양쪽에 같은 지출을 언급할 때 이중 입력되는 사고를 원천 방지합니다.

- 동일 일자(`date`) + 동일 금액(`amount`) + 유사 가맹점 또는 카드 결제 건이 이미 존재할 경우:
  - 기본적으로 **`409 Conflict` (에러 코드 `DUPLICATE_CANDIDATE`)**를 반환합니다.
  - 에러 본문의 `details.duplicateCandidates`에 기존 중복 거래 내역이 담깁니다.
- **강제 등록 방법**: 사용자가 명시적으로 중복 입력이 맞다고 확인해 주었을 때는 요청 body에 `"force": true` (또는 `"allowDuplicate": true`)를 전달하면 중복 검사를 건너뛰고 바로 등록됩니다.

---

### 15-5. 상품권 구매 및 페이즈 현금화 연결 추적
상테크(상품권 재테크) 시 북앤라이프·도서문화상품권 등을 구매하고 페이즈 등에서 현금화할 때, 미현금화 잔여분을 추적하고 현금화 거래와 원본 구매를 상호 연결합니다.

#### 1) 미현금화 상품권 목록 조회
```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/giftcards/unredeemed?month=2026-11" \
  -H "Authorization: Bearer $AGENT_API_KEY"
```
- `data.unredeemed`: 아직 현금화 거래가 연결되지 않은 상품권 구매 거래 목록
- `data.summary.unredeemedCount`, `data.summary.unredeemedAmount`: 미현금화 건수 및 총액

#### 2) 현금화 거래 등록 및 연결
```bash
curl -X POST "https://<PROJECT_REF>.supabase.co/functions/v1/agent-api/v1/giftcards/cashout" \
  -H "Authorization: Bearer $AGENT_API_KEY" \
  -H "Content-Type: application/json; charset=utf-8" \
  -d '{
    "purchaseTransactionId": "<원본 상품권 구매 거래 UUID>",
    "amount": 46000,
    "date": "2026-11-11",
    "merchant": "페이즈 현금화",
    "paymentMethod": "계좌이체"
  }'
```
- 현금화 거래 생성 시 내부적으로 비고(`note`)에 `[linked_tx:<purchaseId>]` 메타데이터 태그를 기록하여 원본 구매 건과 양방향 매핑됩니다.
- 거래 조회(`GET /v1/transactions`) 시 `linkedTransactionId` 필드가 자동으로 추출되어 반환됩니다.

---

### 15-6. `smart-parse` 자연어 인식 및 분류 고도화
1. **체크카드 ID 직접 매핑**:
   - `"KB나라사랑체크"`, `"국민나라사랑체크"`, `"신한나라사랑체크"` 등을 단순 체크카드 결제수단이 아닌 가계부 등록 카드 ID(`kb-nara-check`, `shinhan-nara-check` 등)로 직접 정밀 매칭합니다.
2. **가맹점 한국어 조사 자동 정제**:
   - `"쿠팡에서"`, `"스타벅스로"`, `"배민에게"` 등의 문장에서 `"에서"`, `"으로"`, `"로"`, `"에게"`, `"에"` 조사를 말끔히 제거하여 정식 가맹점명(`쿠팡`, `스타벅스`)으로 추출합니다.
3. **품목 기반 카테고리 우선 판별**:
   - 쿠팡이나 네이버쇼핑 등 종합몰 결제라도 `"아이깨끗해"`, `"세제"`, `"비누"`, `"샴푸"`, `"치약"` 등의 생필품 키워드가 포함되어 있으면 쇼핑(`shopping`) 대신 생활(`living`)로 정확히 분류합니다.
   - 응답 객체에 `categoryId: "living"`뿐만 아니라 시트/장부 분류인 `categoryMajor: "생활비"`, `categoryMinor: "생활"`을 함께 반환하여 즉시 활용할 수 있습니다.

---

## 16. 쇼핑 할인 시즌 (Shopping Events)

홈 화면의 `이달의 쇼핑 할인 시즌` 배너와 가계부 날짜 배지에 표시되는 쇼핑 할인 시즌을 Muse가 조회·등록·수정·삭제할 수 있습니다. (별도 SQL 마이그레이션 없이 `households.settings.shoppingEvents`에 저장됩니다.)

### 16-1. 목록 조회

`GET /v1/shopping-events?month=2026-12&includeBuiltin=true&includeInactive=false`

- `month`: `YYYY-MM` 필터 (선택)
- `year`: `YYYY` 필터 (선택)
- `includeBuiltin`: 기본 `true` (내장 시즌 포함 여부. `false`면 API로 등록한 커스텀 시즌만 반환)
- `includeInactive`: 기본 `false` (`true`면 숨김 처리된 시즌 포함)

### 16-2. 등록 (단건 / 다건 일괄)

`POST /v1/shopping-events`

```json
{
  "name": "올영세일",
  "startDate": "2026-12-01",
  "endDate": "2026-12-07",
  "emoji": "💄",
  "highlightDay": true,
  "tip": "올리브영 연말 빅세일 기간이에요. 생필품 위주로 구매해 보세요."
}
```

- 필수: `name`, `startDate` (`YYYY-MM-DD`, 별칭 `start_date`, `date`)
- 선택: `endDate` (생략 시 `startDate`와 동일), `emoji` (기본 `🏷️`), `dateLabel` (생략 시 `12/1~7` 형태로 자동 생성), `highlightDay` (기본 `false`, `true`면 가계부 날짜 헤더에도 배지 표시), `tip` (별칭 `memo`, `note`, `description`), `id`, `active` (기본 `true`), `upsert` (`true`면 같은 `id`가 있을 때 덮어쓰기)
- 일괄 등록 시 `{ "events": [ ... ], "upsert": true }` 형태도 지원합니다.

### 16-3. 단건 조회·수정·삭제

- `GET /v1/shopping-events/:id`: 단건 조회
- `PATCH /v1/shopping-events/:id` (또는 `PUT`): 이름·기간·팁·`active` 등 수정 (내장 시즌 ID를 수정하면 커스텀 오버라이드로 저장됩니다)
- `DELETE /v1/shopping-events/:id`: 커스텀 시즌 삭제 (내장 시즌 ID를 삭제하면 `active: false` 오버라이드로 숨김 처리됩니다)

> `GET /v1/dashboard?month=YYYY-MM` 응답의 `shoppingEvents` 필드에도 해당 월의 할인 시즌 목록과 `liveCount`가 함께 포함됩니다.


