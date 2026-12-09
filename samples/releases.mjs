const tip = {
  name: "水闸侧道", code: "SG", posts: 146, start: 2500, spacing: 14,
  staging: "在水闸以北的作业平台完成停靠核对。",
  note: "用台阶里侧的标记核对里程，记录积水情况。"
};
const quay = {
  id: "quay",
  label: "北码头巡线",
  summary: "码头外环与水闸侧道的沿线核对",
  advisory: "靠水一侧先核对标志，再顺序更新交班记录。",
  districts: [{
    name: "码头外环", code: "QY", posts: 178, start: 120, spacing: 12,
    staging: "在外环设备柜旁核对停靠位置。",
    note: "保持在外环步行线，依次核对坐标牌。"
  }, tip],
  sections: [
    { heading: "进场", text: "从北侧工作平台进场。先核对第一处坐标牌与值班记录的起点，再转入码头外环。" },
    { heading: "连续核对", text: "外环和侧道各自按表顺序核对。遇到缺失的坐标牌，保留相邻两处编号供下一班定位。" },
    { heading: "交班", text: "标明末次核对时刻、未覆盖的坐标范围以及机柜是否需要再次查看。" }
  ]
};
const ridge = {
  id: "ridge",
  label: "山脊联络线",
  summary: "水塔支线与检修路的段落核对",
  advisory: "从水塔一侧开始，检修路回转位保持畅通。",
  districts: [{
    name: "水塔支线", code: "WT", posts: 155, start: 100, spacing: 18,
    staging: "在水塔旁空坪核对站点及里程。",
    note: "按里程记录护栏断点，使用本段编号。"
  }, {
    name: "检修路", code: "MR", posts: 121, start: 3060, spacing: 17,
    staging: "在回转位边缘核对站点。",
    note: "观察检修路轨面标记和指引方向。"
  }],
  sections: [
    { heading: "上行", text: "根据水塔支线的序号上行。沿线存在多个相邻标号，记录时写全前缀。" },
    { heading: "回程", text: "由检修路返回交接点。将重复记录与首次记录合并后核对缺项。" }
  ]
};
export const editions = [
  {
    id: "harbor-morning",
    title: "海湾线路 · 上午版",
    note: "北码头与山脊首次布点",
    chapters: [quay, ridge]
  },
  {
    id: "harbor-evening",
    title: "海湾线路 · 傍晚版",
    note: "更新水闸交班说明和山脊检修段",
    chapters: [{
      ...quay,
      legendFilename: "quay-map",
      advisory: "水闸交班改在北侧平台完成，外环核对顺序照旧。"
    }, {
      ...ridge,
      districts: [ridge.districts[0], {
        ...ridge.districts[1], posts: 129,
        note: "观察检修路轨面标记，晚班额外记录回转位指引。"
      }]
    }]
  }
];
