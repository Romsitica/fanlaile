/* 四端定义：用户端 / 商户端 / 外卖员端 / 管理员端（各自部署在独立子区） */
export const ENDS = [
  {
    key: 'user',
    label: '用户端',
    role: 'customer',
    badge: '用',
    desc: '食客点餐下单、在线支付、订单追踪与评价',
    base: '/fanlaile-user/',
    register: '/register',
    registerLabel: '食客实名注册',
  },
  {
    key: 'merchant',
    label: '商户端',
    role: 'merchant',
    badge: '商',
    desc: '饭店接单备餐、菜品与优惠管理、经营统计',
    base: '/fanlaile-merchant/',
    register: '/apply',
    registerLabel: '饭店入驻申请',
  },
  {
    key: 'rider',
    label: '外卖员端',
    role: 'rider',
    badge: '骑',
    desc: '骑手取餐配送、路线导航与送达反馈',
    base: '/fanlaile-rider/',
    register: '/apply',
    registerLabel: '骑手申请',
  },
  {
    key: 'admin',
    label: '管理员端',
    role: 'admin',
    badge: '管',
    desc: '平台账号审核、派单调度、收款确认与统计',
    base: '/fanlaile-admin/',
  },
];

export const END_MAP = ENDS.reduce((map, end) => {
  map[end.key] = end;
  return map;
}, {});

export const SUBAREA_BY_ROLE = {
  customer: '/fanlaile-user/',
  merchant: '/fanlaile-merchant/',
  rider: '/fanlaile-rider/',
  admin: '/fanlaile-admin/',
};

export const ROLE_LABEL = {
  customer: '用户端',
  merchant: '商户端',
  rider: '外卖员端',
  admin: '管理员端',
};
