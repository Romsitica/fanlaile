import userArt from './images/cut5.webp';
import merchantArt from './images/merchant.svg';
import riderArt from './images/rider.svg';
import adminArt from './images/admin.svg';

export const SCENES = {
  user: {
    title: '这一餐，吃点好的',
    line: '发现附近好店，把喜欢的味道送到身边。',
    art: userArt, icon: 'bag', action: '去点餐',
  },
  merchant: {
    title: '好生意，从接单开始',
    line: '接单、备餐、看经营数据，在一个工作台打理门店。',
    art: merchantArt, icon: 'store', action: '进入商家工作台',
  },
  rider: {
    title: '每一程，心中有数',
    line: '查看取送地址和建议顺序，随时跟进配送任务。',
    art: riderArt, icon: 'bike', action: '进入骑手工作台',
  },
  admin: {
    title: '平台运营中心',
    line: '洞察经营趋势，统筹订单调度、收款与入驻审核。',
    art: adminArt, icon: 'chart', action: '登录管理后台',
  },
};

export function Scene({ role }) {
  return (
    <div className={'scene scene-' + role} aria-hidden="true">
      <img src={SCENES[role].art} alt="" />
    </div>
  );
}
