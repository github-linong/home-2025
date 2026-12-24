/**
 * Graphs, timeline, synopsis, and visual references.
 * Only confirmed outline and bible relations are solid.
 * Anything not decided is marked undecided. No resolved later plot is added.
 */

export const CHARACTER_GRAPH = {
  width: 720,
  height: 540,
  nodes: [
    { id: "zhao", label: "赵长安", x: 360, y: 270 },
    { id: "father", label: "赵父", x: 150, y: 150 },
    { id: "sun", label: "孙长义", x: 150, y: 390 },
    { id: "lu", label: "陆大侠", x: 560, y: 90 },
    { id: "teller", label: "说书先生", x: 600, y: 250 },
    { id: "swordsman", label: "路过侠客", x: 560, y: 430 },
    { id: "seller", label: "卖菜老人", x: 300, y: 450 },
  ],
  edges: [
    { from: "zhao", to: "father", label: "父子" },
    { from: "father", to: "sun", label: "结义兄弟" },
    { from: "sun", to: "lu", label: "敬仰" },
    { from: "zhao", to: "lu", label: "听故事立志" },
    { from: "teller", to: "lu", label: "讲述" },
    { from: "zhao", to: "teller", label: "听书" },
    { from: "zhao", to: "seller", label: "出手阻拦" },
    { from: "swordsman", to: "seller", label: "解围" },
    { from: "swordsman", to: "zhao", label: "点醒" },
    { from: "sun", to: "zhao", label: "童年相处程度未定", undecided: true },
    { from: "sun", to: "lu", label: "是否见过面未定", undecided: true },
  ],
};

export const STORY_GRAPH = {
  width: 760,
  height: 560,
  nodes: [
    { id: "zhao", label: "赵长安", x: 380, y: 270 },
    { id: "father", label: "赵父", x: 170, y: 180 },
    { id: "sun", label: "孙长义", x: 150, y: 340 },
    { id: "lu", label: "陆大侠", x: 600, y: 120 },
    { id: "town", label: "小镇", x: 380, y: 90 },
    { id: "qingya", label: "青崖剑宗", x: 620, y: 280 },
    { id: "waste", label: "荒原前史", x: 170, y: 490 },
    { id: "bandits", label: "流寇", x: 380, y: 500 },
    { id: "seller", label: "卖菜老人", x: 580, y: 450 },
  ],
  edges: [
    { from: "zhao", to: "father", label: "父子" },
    { from: "father", to: "sun", label: "结义" },
    { from: "zhao", to: "town", label: "第一集所在" },
    { from: "zhao", to: "qingya", label: "几日后入门" },
    { from: "zhao", to: "lu", label: "公开榜样" },
    { from: "zhao", to: "seller", label: "集市阻拦" },
    { from: "father", to: "waste", label: "最后一趟镖" },
    { from: "sun", to: "waste", label: "救人后战死" },
    { from: "bandits", to: "waste", label: "夜袭" },
    { from: "waste", to: "lu", label: "先不关联", undecided: true },
    { from: "sun", to: "zhao", label: "十岁时是否已死未定", undecided: true },
  ],
};

export const TIMELINE = [
  { when: "二十年前", what: "剿邪之战。陆大侠后来被讲述为结束浩劫的公认英雄。第一集不写他的疑点。", state: "已确认于设定与第一集讲述" },
  { when: "赵长安出生", what: "此后才发生最后一趟镖。设定稿里“出生之前”不再作为现行时间。", state: "已确认" },
  { when: "赵长安童年", what: "孙长义活到赵长安童年。童年相处到什么程度仍未定。", state: "部分未定" },
  { when: "出生之后、十岁之前或当时", what: "最后一趟镖：荒原救人、有人出卖、孙长义断后战死、赵父退隐。最后一次走镖是否就是出事那一趟，仍未定。", state: "骨架已有，因果未闭合" },
  { when: "赵长安约十岁", what: "现行第一集。他决定成为大侠，几日后进入青崖剑宗。孙长义不出场。他这时是否已死，仍未定。", state: "第一集已确认，死讯未定" },
  { when: "第一集之后", what: "设定稿写他进入青崖、后来看清英雄传说，并最终面对是否还愿做侠客。分集尚未写成，不补具体事件。", state: "长线方向，未分集" },
];

export const SYNOPSIS =
  "《大侠》写赵长安。他小时候把大侠理解为保护弱小、惩恶扬善的人。第一集里，他在小镇听见陆大侠的故事，在集市上想护住被欺负的卖菜老人，却发现自己还保护不了人。父亲不想他进江湖，仍把旧木剑交给他。几日后他进入青崖剑宗。前史是赵父与孙长义的最后一趟镖：孙长义坚持救人并死去，赵父因此退隐。这段前史先不挂到陆大侠的阴谋上。救人之后的同行、背叛处境、赵父如何得知背叛、货物与任务、逃走条件，以及最后一次走镖是否即出事那一趟，都还没有写定。赵长安最终要回答的是：行侠需要付出代价时，还愿不愿意做侠客。其后分集情节尚未写成。";

export const VISUALS = [
  { src: "./assets/zhao-changan-sheet.jpg", title: "赵长安三视图", note: "参考草图。外貌未定。" },
  { src: "./assets/zhao-father-sheet.jpg", title: "赵父三视图", note: "参考草图。外貌未定。年龄只是设定稿建议。" },
  { src: "./assets/sun-changyi-sheet.jpg", title: "孙长义三视图", note: "参考草图。年龄、外貌未定。刀是设定稿所写兵器。" },
  { src: "./assets/lu-daxia-sheet.jpg", title: "陆大侠三视图", note: "参考草图。外貌未定。第一集不出场。" },
  { src: "./assets/storyteller-sheet.jpg", title: "说书先生三视图", note: "参考草图。外貌未定。" },
  { src: "./assets/passing-swordsman-sheet.jpg", title: "路过侠客三视图", note: "参考草图。姓名未写。深色布袍、佩剑来自现行第一集。" },
  { src: "./assets/vegetable-seller-sheet.jpg", title: "卖菜老人三视图", note: "参考草图。外貌未定。" },
  { src: "./assets/key-teahouse.jpg", title: "关键画面：茶馆听书", note: "第一集开场功能的参考图，不是定稿分镜。" },
  { src: "./assets/key-courtyard.jpg", title: "关键画面：院中练剑", note: "旧镖车、褪色镖旗、木剑。参考图，不是定稿分镜。" },
  { src: "./assets/key-market.jpg", title: "关键画面：集市", note: "卖菜老人与赵长安。参考图，不是定稿分镜。" },
  { src: "./assets/key-qingya-gate.jpg", title: "关键画面：青崖山门", note: "第一集结尾上山。参考图，不是定稿分镜。" },
];
