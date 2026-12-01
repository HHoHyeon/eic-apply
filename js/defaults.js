// 기본 양식: 「2026학년도 창의융합형공학인재양성지원사업 프로그램 지원신청서」(HWP) 항목을 옮긴 것
// 관리자 화면 > 양식 편집에서 자유롭게 수정할 수 있습니다.

export const FIELD_TYPES = {
  section:   '구분 제목/안내문',
  text:      '단답형',
  textarea:  '장문형',
  email:     '이메일',
  tel:       '전화번호',
  number:    '숫자',
  date:      '날짜',
  select:    '드롭다운',
  radio:     '단일 선택',
  checkbox:  '복수 선택',
  file:      '파일 첨부',
  agree:     '동의(체크)',
  signature: '서명',
};

export const CATEGORY_LABELS = {
  program: '프로그램 참여신청',
  contest: '대회 신청',
};

export const STATUS_LABELS = {
  submitted: '접수',
  reviewing: '검토중',
  selected:  '선발',
  rejected:  '미선발',
  hold:      '보류',
};

// 결과보고서 기간 내 제출 안내 (기존 「결과보고서 제출 서약」 문구를 항목으로 나눔)
export const RESULT_REPORT_NOTICE = '1. 선발 시 프로그램 종료 후 10일 이내에 결과보고서를 제출해야 합니다.\n2. 결과보고서를 기간 내에 제출하지 않을 경우 추후 프로그램 지원 대상자에서 제외됩니다.';

export function defaultFields() {
  return [
    { id: 'sec_applicant', type: 'section', label: '지원자 정보', text: '' },
    { id: 'name', type: 'text', label: '성명', required: true, width: 'half', ai: false },
    { id: 'dept', type: 'text', label: '학과', required: true, width: 'half', ai: true },
    { id: 'student_id', type: 'text', label: '학번', required: true, width: 'half', ai: false, placeholder: '숫자만 입력' },
    { id: 'phone', type: 'tel', label: '연락처', required: true, width: 'half', ai: false, placeholder: '010-0000-0000' },
    { id: 'gender', type: 'radio', label: '성별', required: true, width: 'half', ai: false, options: ['남', '여'] },
    { id: 'note', type: 'text', label: '비고(과정·학년)', required: true, width: 'half', ai: false, placeholder: '예) 본과정, 2학년' },
    { id: 'email', type: 'email', label: '이메일', required: true, width: 'half', ai: false },

    { id: 'sec_content', type: 'section', label: '지원 내용', text: '' },
    { id: 'linked', type: 'textarea', label: '연계프로그램 참여 내용', required: true, ai: true, maxLength: 3000,
      help: '예시) 캡스톤디자인 과제 참여내용, 창업동아리 아이템 개발 내용, 수상 및 전시 경험, 교과과정 내 지원 프로그램 관련내용 등' },
    { id: 'linked_files', type: 'file', label: '연계프로그램 관련 첨부(사진 등)', required: false, multiple: true, ai: false,
      help: '사진, 수상 증빙 등 (파일당 10MB 이하)' },
    { id: 'motive', type: 'textarea', label: '지원동기', required: true, ai: true, maxLength: 3000 },
    { id: 'plan', type: 'textarea', label: '활용계획', required: true, ai: true, maxLength: 3000,
      help: "예시) 프로그램 참여 후 학습 내용과 관련한 활용계획 기재 - '코딩을 활용하여 ○○ 프로그램을 개발할 예정이다', '창업아이디어 발표를 통해 창업아이템을 검증받아 사업화를 진행할 예정이다' 등" },

    { id: 'sec_agree', type: 'section', label: '동의 및 서명', text: '' },
    { id: 'privacy', type: 'agree', label: '개인정보 수집·이용 동의', required: true, ai: false,
      text: '수집 항목: 성명, 학과, 학번, 연락처, 성별, 과정·학년, 이메일 등\n수집 목적: 프로그램 지원자 선발 및 운영, 결과 안내\n보유 기간: 사업 종료 후 5년\n위 개인정보 수집·이용에 동의하지 않을 수 있으나, 동의하지 않을 경우 지원이 제한됩니다.' },
    // box: true → 신청서 출력 시 [ 주의 및 제출 사항 확인 ] 칸으로 따로 표시
    { id: 'pledge', type: 'agree', box: true, label: '주의 및 제출 사항 확인', required: true, ai: false,
      text: RESULT_REPORT_NOTICE },
    { id: 'signature', type: 'signature', label: '지원자 서명', required: true, ai: false },
  ];
}

export function defaultRubric() {
  // 「2026 참가학생 선발 평가 기준」
  return [
    { id: 'r_gpa',    name: '직전학기 성적',   max: 20, manual: true,
      description: '직전학기 성적(4.5점 만점 기준) - 관리자 수기 입력' },
    { id: 'r_fit',    name: '프로그램 적합성', max: 30,
      description: '전공 및 보유 역량과 프로그램의 연관성, 참여 적합성' },
    { id: 'r_motive', name: '지원동기',        max: 20,
      description: '지원 목적의 명확성, 참여 의지 및 적극성' },
    { id: 'r_plan',   name: '활용계획',        max: 30,
      description: '프로그램 참여 후 습득한 지식 및 기술의 활용 가능성, 계획의 구체성' },
  ];
}

// 동점자 처리 우선순위: 활용계획 > 프로그램 적합성 > 지원동기 > 직전학기 성적
export function defaultTiebreak() { return ['r_plan', 'r_fit', 'r_motive', 'r_gpa']; }

export function defaultForm() {
  return {
    slug: 'apply-2026',
    category: 'program',
    title: '2026학년도 창의융합형공학인재양성지원사업 프로그램 지원신청서',
    description: '프로그램 참여를 희망하는 학생은 아래 신청서를 작성해 제출해 주세요.\n작성 중인 내용은 이 브라우저에 자동 임시저장됩니다.',
    status: 'open',
    open_at: null,
    close_at: null,
    fields: defaultFields(),
    rubric: defaultRubric(),
    tiebreak: defaultTiebreak(),
    select_count: 2,
    ai_instructions: '공학계열 전문대학 재학생 대상 프로그램 선발 평가입니다. 글의 분량보다 내용의 구체성과 사실성을 중시하고, 근거 없이 높은 점수를 주지 마세요.\n- 프로그램 적합성: 학과(전공)와 연계프로그램 참여 내용을 근거로, 보유 역량이 프로그램과 얼마나 연관되는지 평가\n- 지원동기: 지원동기 항목을 근거로 평가\n- 활용계획: 활용계획 항목을 근거로 평가\n- 기존 사업·프로그램 참여 횟수 자체는 평가에 반영하지 않음',
    addressee: '명지전문대학 공학기술교육혁신센터장 귀하',
    footer_note: '※ 참고사항 : 필요 서류는 주관기관에 의해 변경될 수 있음',
    show_result: false,
  };
}

// ---------------------------------------------------------------------
// 대회 신청 예시 양식 (관리자 화면에서 수정해 사용)
// ---------------------------------------------------------------------
export function contestForm() {
  return {
    slug: 'contest-2026',
    category: 'contest',
    title: '2026 공학 창의 아이디어 경진대회 참가신청서',
    description: '대회 참가를 희망하는 팀(개인)은 대표자가 아래 신청서를 작성해 제출해 주세요.\n※ 예시 양식입니다. 관리자 화면 > 양식 편집에서 대회 요강에 맞게 수정하세요.',
    status: 'open',
    open_at: null,
    close_at: null,
    fields: [
      { id: 'sec_leader', type: 'section', label: '대표자 정보', text: '' },
      { id: 'name', type: 'text', label: '성명', required: true, width: 'half', ai: false },
      { id: 'dept', type: 'text', label: '학과', required: true, width: 'half', ai: true },
      { id: 'student_id', type: 'text', label: '학번', required: true, width: 'half', ai: false },
      { id: 'phone', type: 'tel', label: '연락처', required: true, width: 'half', ai: false, placeholder: '010-0000-0000' },
      { id: 'email', type: 'email', label: '이메일', required: true, width: 'half', ai: false },
      { id: 'team_name', type: 'text', label: '팀명', required: false, width: 'half', ai: false, help: '개인 참가는 비워 두세요.' },
      { id: 'members', type: 'textarea', label: '팀원 정보', required: false, ai: false, maxLength: 1000,
        placeholder: '한 줄에 한 명씩: 성명 / 학과 / 학번', help: '대표자를 제외한 팀원을 적어 주세요.' },
      { id: 'sec_entry', type: 'section', label: '출품 내용', text: '' },
      { id: 'field', type: 'radio', label: '참가 분야', required: true, ai: true, options: ['아이디어', '시제품(작품)', '소프트웨어'] },
      { id: 'title', type: 'text', label: '작품(아이디어)명', required: true, ai: true, maxLength: 100 },
      { id: 'summary', type: 'textarea', label: '작품 개요', required: true, ai: true, maxLength: 3000,
        help: '해결하려는 문제, 핵심 아이디어, 구현 방법을 적어 주세요.' },
      { id: 'effect', type: 'textarea', label: '기대효과 및 활용방안', required: true, ai: true, maxLength: 2000 },
      { id: 'entry_files', type: 'file', label: '작품 설명자료(선택)', required: false, multiple: true, ai: false, help: 'PPT, PDF, 사진 등 (파일당 10MB 이하)' },
      { id: 'sec_agree', type: 'section', label: '동의 및 서명', text: '' },
      { id: 'privacy', type: 'agree', label: '개인정보 수집·이용 동의', required: true, ai: false,
        text: '수집 항목: 성명, 학과, 학번, 연락처, 이메일, 팀원 정보 등\n수집 목적: 대회 참가자 관리, 심사 및 결과 안내\n보유 기간: 사업 종료 후 5년\n위 개인정보 수집·이용에 동의하지 않을 수 있으나, 동의하지 않을 경우 참가가 제한됩니다.' },
      { id: 'signature', type: 'signature', label: '대표자 서명', required: true, ai: false },
    ],
    rubric: [
      { id: 'c_creative', name: '창의성', max: 30, description: '아이디어의 독창성과 참신성' },
      { id: 'c_tech', name: '기술성', max: 30, description: '공학적 타당성과 구현 방법의 구체성' },
      { id: 'c_feasible', name: '실현가능성', max: 20, description: '제작·사업화 등 실제 구현 가능성' },
      { id: 'c_effect', name: '기대효과', max: 20, description: '활용 가능성과 파급효과' },
    ],
    tiebreak: ['c_creative', 'c_tech', 'c_feasible', 'c_effect'],
    select_count: 0,
    ai_instructions: '공학계열 전문대학 재학생 대상 경진대회 서류 심사입니다. 글의 분량보다 아이디어의 구체성과 공학적 타당성을 중시하세요.',
    addressee: '명지전문대학 공학기술교육혁신센터장 귀하',
    footer_note: '',
    show_result: false,
  };
}

// ---------------------------------------------------------------------
// 시험 운영용 예시: 「2026년 창의융합형공학인재양성지원사업 제주형 스마트팩토리 캠프 계획(안)」(260928)
//   계획안에 있는 사실만 옮김. 학내 접수 기간·선발 인원·학내 문의처는 관리자가 정함.
// ---------------------------------------------------------------------
function campSchedule() {
  const head = ['일자', '장소', '시간', '내용', '비고'];
  const days = [
    ['1일차', [
      ['제주한라대학교 신관동 1층 Learning 5.0 Space', '~ 13:00', '집결', ''],
      ['제주한라대학교 신관동 1층 Learning 5.0 Space', '13:00 ~ 14:00 (1h)', '스마트제조혁신센터 사업 소개\n제주지역 스마트팩토리 현황 및 지역 산업의 특징(가제)', ''],
      ['이동', '14:00 ~ 15:00', '학교 → 업체 이동', '14:00 출발, 전세버스 2대'],
      ['제키스', '15:00 ~ 17:00 (2h)', '스마트팩토리 산업체 소개 및 견학', 'A/B조 나눠서 견학 진행'],
      ['신일농장', '15:00 ~ 17:00 (2h)', '스마트팩토리 산업체 소개 및 견학', 'A/B조 나눠서 견학 진행'],
      ['이동', '17:00 ~ 17:30', '업체 → 호텔 이동', ''],
      ['호텔', '17:30 ~ 18:00', '체크인', '연회장'],
      ['호텔', '18:00 ~', '석식', ''],
    ]],
    ['2일차', [
      ['호텔', '~ 09:30', '조식', ''],
      ['호텔', '09:30 ~ 09:50', '등록 및 접수', ''],
      ['호텔', '09:50 ~ 10:00', '개회사 및 축사', ''],
      ['호텔', '10:00 ~ 12:00 (2h)', 'AI를 활용한 스마트 제조혁신(가제)', '섭외중'],
      ['호텔', '12:00 ~ 13:00', '중식', ''],
      ['이동', '13:00 ~ 14:00', '호텔 → 업체 이동', '전세버스'],
      ['산업체', '14:00 ~ 16:00 (2h)', '스마트팩토리 산업체 소개 및 견학', '섭외중'],
      ['문화체험', '16:00 ~ 17:30', '문화체험 및 이동', ''],
      ['호텔', '18:00 ~', '석식', ''],
    ]],
    ['3일차', [
      ['호텔', '~ 10:00', '조식 및 퇴실', ''],
      ['호텔', '10:00 ~ 12:00 (2h)', '스마트팩토리 캠프 총평', ''],
      ['이동', '12:00 ~ 13:00', '호텔 → 제주공항 → 제주한라대학교', '전세버스'],
    ]],
  ];
  const cells = head.map((text, c) => ({ r: 0, c, rs: 1, cs: 1, text }));
  let r = 1;
  for (const [day, rows] of days) {
    cells.push({ r, c: 0, rs: rows.length, cs: 1, text: day });
    rows.forEach((row, i) => row.forEach((text, j) => cells.push({ r: r + i, c: j + 1, rs: 1, cs: 1, text })));
    r += rows.length;
  }
  return { rows: r, cols: head.length, cells };
}

export function campForm() {
  const fields = defaultFields().filter((f) => !['note', 'linked', 'linked_files', 'pledge', 'privacy', 'signature', 'sec_agree'].includes(f.id));
  const at = (id) => fields.findIndex((f) => f.id === id);
  fields.splice(at('phone'), 0, { id: 'grade', type: 'select', label: '학년', required: true, width: 'half', ai: false, options: ['1학년', '2학년', '3학년', '4학년(전공심화)'] });
  fields.find((f) => f.id === 'gender').help = '숙소 배정에 사용합니다.';
  fields.splice(at('motive'), 0, { id: 'related', type: 'textarea', label: '스마트팩토리·자동화 관련 경험', required: true, ai: true, maxLength: 2000,
    help: '관련 교과목 수강, 캡스톤디자인·프로젝트, 자격증, 현장실습 등. 없으면 "없음"이라고 적어 주세요.' });
  fields.find((f) => f.id === 'plan').help = '캠프에서 보고 배운 스마트팩토리 기술을 전공 수업·졸업작품·진로 준비에 어떻게 활용할지 적어 주세요.';
  fields.push(
    { id: 'sec_confirm', type: 'section', label: '참가 확인 및 서명', text: '' },
    { id: 'schedule_ok', type: 'agree', label: '일정 및 집결 장소 확인', required: true, ai: false,
      text: '기간: 2026. 11. 19.(목) ~ 11. 21.(토) / 2박 3일\n집결: 1일차 13:00까지 제주한라대학교 신관동 1층 Learning 5.0 Space\n위 일정과 집결 장소를 확인하였으며 캠프에 참여할 수 있습니다.' },
    { id: 'pledge', type: 'agree', box: true, label: '주의 및 제출 사항 확인', required: true, ai: false,
      text: RESULT_REPORT_NOTICE + '\n3. 캠프 일정은 사정에 따라 다소 변경될 수 있습니다.\n4. 준비물: 개인 세면도구, 여벌 옷, 필기도구 등 개인물품' },
    { id: 'privacy', type: 'agree', label: '개인정보 수집·이용 동의', required: true, ai: false,
      text: '수집 항목: 성명, 학과, 학번, 학년, 연락처, 성별, 이메일\n수집 목적: 캠프 참가자 선발 및 운영(숙소 배정 포함), 주관기관 참가 신청, 결과 안내\n보유 기간: 사업 종료 후 5년\n위 개인정보 수집·이용에 동의하지 않을 수 있으나, 동의하지 않을 경우 지원이 제한됩니다.' },
    { id: 'signature', type: 'signature', label: '지원자 서명', required: true, ai: false },
  );
  const rubric = defaultRubric();
  rubric.find((r) => r.id === 'r_fit').description = '전공 및 스마트팩토리·자동화 관련 경험과 캠프 내용(스마트팩토리 산업체 견학, AI 활용 스마트 제조혁신 교육)의 연관성';
  return {
    slug: 'jeju-smartfactory-camp-test',
    category: 'program',
    title: '2026년 제주형 스마트팩토리 캠프 참여 학생 모집 (시험 운영)',
    description: '[시험 운영용 예시] 「제주형 스마트팩토리 캠프 계획(안)」을 바탕으로 만든 모집입니다. 학내 접수 기간·선발 인원·문의처를 정한 뒤 공개하세요.',
    status: 'draft',
    open_at: null,
    close_at: null,
    fields,
    rubric,
    tiebreak: defaultTiebreak(),
    select_count: 0,
    activity_period: '2026. 11. 19.(목) ~ 11. 21.(토) / 2박 3일',
    location: '라온호텔앤리조트 (제주 한림읍) · 산업체 견학',
    period_note: '',
    ai_instructions: '전문대학 공학계열 재학생 대상 「제주형 스마트팩토리 캠프」(스마트팩토리 산업체 견학, AI 활용 스마트 제조혁신 교육, 2박 3일) 참가 학생 선발 평가입니다. 글의 분량보다 내용의 구체성과 사실성을 중시하고, 근거 없이 높은 점수를 주지 마세요.\n- 프로그램 적합성: 학과(전공)와 스마트팩토리·자동화 관련 경험을 근거로 평가\n- 지원동기: 지원동기 항목을 근거로 평가\n- 활용계획: 활용계획 항목을 근거로 평가',
    addressee: '명지전문대학 공학기술교육혁신센터장 귀하',
    footer_note: '※ 참고사항 : 필요 서류는 주관기관에 의해 변경될 수 있음',
    show_result: false,
    notice: {
      title: '2026년 제주형 스마트팩토리 캠프 참여 학생 모집',
      summary: '지역주력산업 연계 스마트팩토리 맞춤형 창의공학인재양성을 목표로, 스마트팩토리의 기본 정의를 익히고 현장 전문가를 통해 제주지역 스마트팩토리 운영 현황과 기술이 산업현장에서 어떻게 구현되었는지 알아보는 캠프입니다.',
      overview: [
        { label: '활동 기간', value: '2026. 11. 19.(목) ~ 11. 21.(토) / 2박 3일' },
        { label: '장소', value: '(교육) 라온호텔앤리조트 (한림읍 소재)\n(견학) 제키스, 신일농장 등 (예정)' },
        { label: '주관', value: '제주한라대학교 공학기술교육혁신센터, 제주테크노파크 스마트제조혁신센터, 신성대학교 공학기술교육혁신센터, 조선이공대학교 공학기술교육혁신센터' },
        { label: '참여 대상', value: '전국 전문대학 공학계열 재학생 50명 내외 (운영진 포함 70명 이내)\n대학별 2~4명 추천' },
        { label: '비용·숙박', value: '라온호텔앤리조트 이용\n교통비 및 호텔 이용 비용(숙박, 조식)은 참여대학 부담, 1일차 석식·2일차 중식 및 석식은 주최측 부담' },
        { label: '준비물', value: '개인 세면도구, 여벌 옷, 필기도구 등 개인물품' },
        { label: '집결 장소', value: '제주한라대학교 신관동 1층 Learning 5.0 Space (1일차 13:00까지)' },
        { label: '문의', value: '명지전문대학 공학기술교육혁신센터 (연락처 확인 필요)' },
      ],
      schedule: campSchedule(),
      notes: '※ 일정은 사정에 따라 다소 변경될 수 있음.\n제주국제공항 → 제주한라대학교\n- 버스: 331번(제주국제공항6 탑승 → 제주한라대학교(서) 하차, 28분 소요, 40~50분 배차) / 365번(제주국제공항6 탑승 → 제주한라대학교(종점) 하차, 35분 소요, 15~20분 배차)\n- 택시: 공항 택시승강장 → 제주한라대학교 정문, 15분 소요(약 8,000원 예상)',
      deadline: null,
      deadline_text: '~ 2026. 10. 23.(금) 15:00까지 (주관기관 제출 마감)',
      activity_period: '2026. 11. 19.(목) ~ 11. 21.(토) / 2박 3일',
      location: '라온호텔앤리조트 (한림읍 소재)',
    },
  };
}

// ---------------------------------------------------------------------
// 메인 화면 기본값
// ---------------------------------------------------------------------
export function defaultSite() {
  return {
    hero_title: '창의융합형 공학인재를 키웁니다',
    hero_text: '명지전문대학 공학기술교육혁신센터는 캡스톤디자인, 현장연수, 경진대회 등 다양한 프로그램으로 학생들의 공학 실무 역량 향상을 지원합니다.',
    contact: '',
    photos: [
      { path: 'sample:1', caption: '캡스톤디자인 작품 전시회' },
      { path: 'sample:2', caption: '공학 창의 아이디어 경진대회' },
      { path: 'sample:3', caption: '코딩·AI 실습 캠프' },
      { path: 'sample:4', caption: '산업체 현장 견학' },
    ],
  };
}

// 실제 사진을 올리기 전 보여줄 예시 그림(SVG)
export function samplePhoto(n) {
  const sets = {
    1: ['#1f4e8c', '#3b82c4', '<rect x="470" y="210" width="260" height="170" rx="10" fill="#fff" opacity=".95"/><circle cx="600" cy="295" r="48" fill="none" stroke="#1f4e8c" stroke-width="14"/><g fill="#1f4e8c">' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="593" y="225" width="14" height="22" transform="rotate(${a} 600 295)"/>`).join('') + '</g><rect x="440" y="380" width="320" height="18" rx="4" fill="#0e2a4f" opacity=".5"/>'],
    2: ['#0f766e', '#14b8a6', '<path d="M540 200h120v60a60 60 0 0 1-120 0z" fill="#fde68a"/><path d="M540 215h-40a40 40 0 0 0 40 50M660 215h40a40 40 0 0 1-40 50" fill="none" stroke="#fde68a" stroke-width="12"/><rect x="585" y="318" width="30" height="40" fill="#fde68a"/><rect x="545" y="356" width="110" height="26" rx="6" fill="#fde68a"/>'],
    3: ['#312e81', '#6366f1', '<rect x="440" y="200" width="320" height="200" rx="14" fill="#0b1026"/><rect x="456" y="216" width="288" height="168" rx="6" fill="#111a3d"/><g fill="none" stroke-width="10" stroke-linecap="round"><path d="M540 260l-40 40 40 40" stroke="#a5b4fc"/><path d="M660 260l40 40-40 40" stroke="#a5b4fc"/><path d="M620 250l-40 100" stroke="#fde68a"/></g><rect x="400" y="400" width="400" height="16" rx="6" fill="#0b1026"/>'],
    4: ['#7c2d12', '#ea580c', '<path d="M420 400V260l90 50v-50l90 50v-50l90 50v-90h50v240z" fill="#fff" opacity=".93"/><rect x="455" y="340" width="36" height="36" fill="#ea580c"/><rect x="545" y="340" width="36" height="36" fill="#ea580c"/><rect x="635" y="340" width="36" height="36" fill="#ea580c"/>'],
  };
  const [a, b, art] = sets[n] || sets[1];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="1200" height="600" fill="url(#g)"/><circle cx="1050" cy="90" r="160" fill="#fff" opacity=".07"/><circle cx="140" cy="560" r="220" fill="#fff" opacity=".06"/><g transform="translate(240 0)">${art}</g><text x="1170" y="580" text-anchor="end" font-family="sans-serif" font-size="22" fill="#fff" opacity=".75">예시 이미지 · 관리자 화면에서 실제 사진으로 교체</text></svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
