// 第 11 版案卷重放所用的原始兵种系数。
const troopsV11={
  // 攻守、行军和口粮为相对倍数，cost 为原营兵募兵费的倍数。
  regular:{attack:1,defense:1,speed:1,food:1,cost:1},
  guard:{attack:.82,defense:.92,speed:.96,food:1,cost:.65},
  borderHorse:{attack:1.05,defense:.98,speed:1.19,food:1.3,cost:1.30},
  guanning:{attack:1.13,defense:1.07,speed:1.14,food:1.35,cost:1.65},
  retinue:{attack:1.17,defense:1.09,speed:1.13,food:1.35,cost:1.7},
  wagon:{attack:.89,defense:1.2,speed:.82,food:1.1,cost:1.3},
  firearm:{attack:1.07,defense:1.03,speed:.97,food:1.05,cost:1.25},
  pike:{attack:1.03,defense:1.05,speed:1,food:1,cost:1.18},
  zhejiang:{attack:1.1,defense:1.08,speed:1,food:1,cost:1.23},
  bannerHorse:{attack:1.09,defense:1.02,speed:1.13,food:1.3,cost:1},
  bannerFoot:{attack:1.03,defense:1.07,speed:.98,food:.95,cost:1},
  han:{attack:.95,defense:1,speed:1,food:.95,cost:1},
  refugee:{attack:.85,defense:.87,speed:.98,food:.85,cost:1},
  rebelCore:{attack:1.17,defense:1.1,speed:1.05,food:1.1,cost:1},
} as const;

// 原型规则中的比例、阈值、时间间隔和初始数值。地形、朝臣与诏令系数随内容数据维护。
export const B = {
  calendar: { start: '1627-10-02', end: '1644-04-25', dayMs: 86_400_000, jinInterval: 5, liuInterval: 4, liuPhase: 2 },
  initial: { taicang: 80, neitang: 200, minxin: 50, wending: 45, weiwang: 50, arrears: 0, cab: 'huangliji' },
  limits: { statMax: 100, moneyMin: -999, moneyMax: 99_999, logEntries: 80 },
  march: { ming: .5, jin: .8, liu: .65, morale: .9, river: .8, wall: 1.5, hostileCity: 6, routedSpeed: 1.3 },
  combat: {
    moraleBase: .3, moraleScale: .7, general: .06, river: .2, fort: .15, wall: 1.3,
    preferredRetreat: 5, retreatNoise: 2, retreatTerrain: .3, routeDays: 7, moraleFloor: .05,
    chasedStrength: .85, dailyLoss: .012, varianceMin: .8, varianceMax: 1.2, shock: 3, fatigue: .015,
    defeatMorale: .22, disbandBelow: 400,
    defeatPrestige: 1.5, victoryPrestige: 2, victoryLossWan: .8,
    siegeBase: .4, siegeMorale: .6, siegeScale: 70_000, capitalSiege: 3, siegeDecay: .03,
    majorFort: 4, majorUnrest: 3, minorUnrest: 1, majorPrestige: 4, minorPrestige: 1.5,
    recapturePrestige: 6, liuCaptureRecruits: 2000,
  },
  economy: {
    arrearsMoraleFloor: .3, arrearsMoraleLoss: .12, recoveryOwn: .03, recoveryOther: .012,
    attrition: .999, liuDailyGrowthLimit: 30_000, liuDailyGrowth: 1.0016,
    taxBase: .75, taxPeopleBase: .7, taxPeopleScale: .6, taxStabilityBase: .8, taxStabilityScale: .2,
    payrollUnit: 10_000, fixed: 6, repayRate: .8, peopleDecay: .15, famineYear: '1637', famineDecay: .35,
    liuCityDecay: .06, stabilityTarget: 50, stabilityRecovery: .1, stabilityArrears: 2, stabilityPenalty: .3,
    jinPrestigeDecay: .1, prestigeTarget: 50, prestigeRecovery: .05,
    mutinyArrears: 3, mutinyChance: .08, mutinyFraction: .2, mutinyLongitude: 114.2, mutinyMin: 1500,
    jinGrowthLimit: 35_000, jinGrowth: 1200, revoltStart: '1628-06', revoltPeople: 45,
    revoltChanceScale: 50, revoltChanceLimit: .6, revoltBase: 3000, revoltScale: 200, revoltQuality: .42,
  },
  // 固定锚点校准。旧周沿用上面的原倍率，续局在提交新周时使用这组流寇扩张参数。
  rebelCalibration:{
    liuDailyGrowth:1.0010, liuDailyGrowthLimit:28_000,
    revoltChanceLimit:.50, revoltScale:170, liuCaptureRecruits:1500,
  },
  court:{
    // 在京官员一票，现任内阁首辅两票。独断扣威望和朝廷稳定。
    voteWeight:1,cabinetWeight:2,edictPrestige:6,edictStability:5,
    // 三饷的每月银两和新版安定目标降幅，peace 保留给第 13 版旧周。
    levies:{liaoxiang:{silver:9,peace:1,targetLoss:13},jiaoxiang:{silver:7,peace:1.2,targetLoss:12},lianxiang:{silver:5,peace:.8,targetLoss:11}},
    // 每开一饷，省级月度民变概率、人口流失随之增加。受灾省当月两者加倍。
    levyUnrest:{seedSalt:0x2976a551,refugeeRate:.00023,revoltChance:.022,disasterMultiplier:2,bands:1800,revoltPeace:37},
  },
  diplomacy:{
    // 边衅和关系使用 0–100 标尺。边衅满值由后金现有入寇调度消费。
    seedSalt:0x81e3519d,borderInitial:25,borderMax:100,borderCooling:2,
    borderFortify:12,borderRefuse:20,borderKill:35,borderWar:12,borderAfterRaid:40,
    envoyAt:60,envoyWeeks:6,envoyCooldownWeeks:13,
    // 停战、互市及抚赏的周数、金额（万两）和声望效果。
    peaceWeeks:16,peaceQingyi:6,peaceBorder:15,marketWeeks:26,marketSilver:3,jinMarketSilver:3,
    // 岁币单位为万两，签约首付，下一年同月初再付。边衅超过要价门槛按档加价。
    peaceTerms:{silver:8,market:10},tributeInstallments:2,borderDemandAt:60,borderPriceStep:15,borderSurcharge:3,
    // 战果追溯六周，夺城的谈判分量比一次野战高；京师围城积累到四分之一也判攻势占优。
    peaceLookbackWeeks:6,cityVictoryWeight:2,battleVictoryWeight:1,capitalSiegeAdvantage:.25,
    peaceCooldownWeeks:8,peacePrestige:2,renewalQingyi:3,renewalPrestige:2,
    chaharInitial:45,jinMongolInitial:55,patronageCost:8,patronageGain:22,
    allianceAt:65,allianceCost:6,allianceWeeks:26,chaharSoldiers:3500,chaharQuality:.60,
    divideMongolCost:5,divideMongolLoss:20,
    // 大举入寇沿用现有集合、路径与撤军逻辑，只提高入寇兵牌数。
    majorRaidArmies:4,
    // 朝鲜岁贡、援兵和战役。明军援朝从现有部队分出援军。
    tributeSilver:2,koreanAidCost:5,koreanAidWeeks:12,koreanAidSoldiers:2500,koreanQuality:.60,
    koreaWarWeeks:12,koreaDefenders:4000,koreaInvaders:9000,koreaInvaderQuality:.85,
    koreaReliefCost:4,koreaReliefTroops:3000,koreaReliefMinimum:6000,koreaIgnorePrestige:3,
    // 招抚后按实际兵员付银，复叛按周查并受欠饷、将领忠诚影响。
    pacifyBase:5,pacifyPerWan:6,pacifyLoyalty:48,pacifyGraceWeeks:1,pacifyRiskWeeks:16,
    relapseBase:.05,relapseArrears:.04,relapseLowLoyalty:.08,relapseMax:.40,
    divideLiuCost:4,divideLiuMorale:.16,divideLiuWeeks:5,
  },
  jin: {
    firstAutumnMonth: 8, lastWinterMonth: 1, breather: 60, expeditionChance: .14, raidYear: 1629, raidChance: .7,
    minArmy: 8000, raidDays: 90, siegeDays: 70, raidArmies: 3, siegeArmies: 2, passRadius: 1,
    retreatStrength: .55, retreatMorale: .25, homeRadius: 6, interceptRatio: .8,
    capitalRadius: 8, siegeLongitude: 119.6, defenderRadius: 1, taxWeight: 2, capitalBonus: 2,
    distancePenalty: .5, defensePenalty: 4, attackRadius: 3, attackRatio: 1.3, attackChance: .5,
  },
  liu: { threatRadius: 2, threatRatio: 1.2, cityRadius: 14, defenderRadius: 1, distancePenalty: .35, fortPenalty: .6, defensePenalty: 3,
    // 前四年优先扩张北方及内陆，仍可打附近的漕运城。到期后恢复原目标评分。
    earlyCanalUntil:'1632-01-01', earlyCanalPenalty:12 },
  // 留都及漕运要地的开局常驻守备。城防为内部值，面板以十倍点数显示。
  canalGarrisons: {
    nanjing:{soldiers:17_000,quality:.56,fort:7}, huaian:{soldiers:8_500,quality:.52,fort:5},
    xuzhou:{soldiers:6_500,quality:.50,fort:4}, linqing:{soldiers:6_500,quality:.50,fort:4},
  },
  turns: {
    mainArmy: 20_000, forecastTurns: 4, replayDayMs: 300, autoLimit: 52,
    // 未下令提醒允许再次提交的时间窗，单位为毫秒。它仅计界面时间。
    confirmMs: 3000,
  },
  stances: { holdDefense: 1.1, avoidRatio: 1.2, pursueLimit: 2 },
  troopsV11,
  // 攻守、口粮、募兵费相对于营兵。行军速度倍率沿用第 11 版。
  troops:{
    ...troopsV11,
    guard:{...troopsV11.guard,attack:.75,defense:.85},
    borderHorse:{...troopsV11.borderHorse,food:1.13},
    guanning:{...troopsV11.guanning,attack:1.45,defense:1.25,food:1.14},
    retinue:{...troopsV11.retinue,attack:1.60,defense:1.35,food:1.18},
    wagon:{...troopsV11.wagon,attack:.95,defense:1.45,cost:1.55},
    firearm:{...troopsV11.firearm,attack:1.15,defense:1.25,food:1.09},
    pike:{...troopsV11.pike,attack:1.15,defense:1.20,food:1.04,cost:1.30},
    zhejiang:{...troopsV11.zhejiang,attack:1.30,defense:1.25,food:1.13,cost:1.33},
    bannerHorse:{...troopsV11.bannerHorse,attack:1.40,defense:1.18},
  },
  military:{
    // 默认编成比例按旧部队势力和驻地转换，归一化旧军基础攻、守与速度。
    templates:{ming:{regular:1},liaodong:{regular:.8,guanning:.2},jin:{bannerHorse:.65,bannerFoot:.25,han:.1},
      liu:{refugee:.85,rebelCore:.15},mongol:{borderHorse:1},korea:{regular:1}},
    // 交战加成按双方兵种占比计算。火器国策和白杆兵山战另乘加成。
    countersV11:{horseFirearm:.12,firearmInfantry:.13,wagonHorse:.15},
    counters:{horseFirearm:.28,firearmInfantry:.27,wagonHorse:.30}, westFirearms:1.12, mountainPike:1.17,
    // 军伍经验分，达到两道门槛分别获得 10% 和 20% 战力加成。
    ranks:{trained:6,elite:18,trainedPower:1.1,elitePower:1.2,maxExperience:30,contact:1,victory:2},
    // 卫所初始可募军户、未被围且整饬完成后的月增量、以及每城上限。
    households:{initial:8000,monthly:250,maximum:12000},
    // 武将初始忠诚、兵权、升迁与事件概率。武将使用同一 Mulberry32 算法的独立游标。
    seedSalt:0x93a75d21, loyalty:80, qingyi:50, refuseBelow:30, defectBelow:15, monitoredFloor:40,
    refuseChance:.35, defectChance:.18, woundChance:.12, captureChance:.45, persuasionChance:.20,
    woundWeeks:3, largeArmy:40_000, powerLoyalty:1, swordPowerPenalty:2, arrearsLoyalty:2, victoryLoyalty:2, colleagueLoss:4,
    // 接战与胜负计入战功，升迁先加攻、后加守。安抚与赎回费用为万两。
    officerXp:{contact:1,loss:2,victory:4,level:14,statGain:1},
    pardon:{silver:12,prestige:3,loyalty:15}, ransom:18, monitorPower:.90, donglinDiscontent:5,
    // 无据问罪的旧部士气和清议扣减。家丁额度按将领累积，以人数计。
    jail:{loyalty:20,morale:.20,qingyi:10}, retainerLimits:{ordinary:800,renowned:1800},
  },
  supply: {
    // 模拟和存档粮数均用内部单位。每 1 个内部单位显示为 10 石，只有界面做换算。
    displayGrainFactor:10,
    // 一周兵粮（内部单位/人），以及山地折算和接近范围边沿的提示。
    ration:.008, range:6, mountainCost:2, edge:1, jinInsideBonus:3, frontierBonus:2,
    // 京仓开局库存、漕运月基数与在途损耗，以及每次按四周估算的军粮拨付。
    initialDepot:36_000, shipment:17_000, legacyShipment:12_000, canalLoss:.25, dredgedLossFactor:.5, allocationWeeks:4,
    // 京师居民当月全数缺给时的安定扣减，部分缺给按缺粮比例计算。
    capitalShortagePeace:6,
    // 漕运重新有入账时，低库存优先留一成新粮重建周转储备，直到达到目标。
    depotRecoveryTarget:12_000, depotRecoveryShare:.10,
    // 十一月至次年二月封冻。各港的月拨上限按内部粮食单位计算。
    seaLift:{iceMonths:[11,12,1,2] as readonly number[], quotas:{ningyuan:600,jinzhou:350,juehuadao:150}},
    // 断粮每周降低的士气与兵员。围城断粮另算士气，城防更快被攻破。
    moraleLoss:.08, troopLoss:.03, siegeMoraleLoss:.15, hungrySiegeSpeed:1.5,
    // 按守军栏估算没有独立兵牌的城内守卒。解围转运以半仓为上限，粮源留半仓。
    guardsPerSlot:1000, reliefRange:6, reliefFill:.5, donorReserve:.5,
    // 就地取粮波及两格内的城，所在城与周边的安定扣减不同。
    forageRadius:2, forageCityPeace:2, forageNearbyPeace:1,
  },
  orders: {
    cabinetDays: 60, cabinetStability: -4, cutFraction: .3, cutQuality: .08, splitMinimum: 6000,
    recruitCost: 12, recruits: 5000, recruitQuality: .45, recruitMorale: .6,
  },
  cities: {
    // 各级建筑栏、开局丁口（人）、产出、可驻防部数，以及升至下一级的要求。
    ranks: {
      xian:{slots:2,people:30_000,output:0,garrison:1,upgrade:{people:36_000,buildings:2,silver:6}},
      zhou:{slots:3,people:60_000,output:.05,garrison:2,upgrade:{people:78_000,buildings:3,silver:12}},
      fu:{slots:5,people:120_000,output:.10,garrison:3},
      jing:{slots:8,people:300_000,output:.15,garrison:4},
    },
    // 费用单位为万两，工期单位为周。城防以面板的十倍点数表示。
    buildings: {
      walls:{silver:8,weeks:3,fort:20}, towers:{silver:12,weeks:4,fort:15,enemyLoss:.15},
      fields:{silver:5,weeks:2,grain:1800,capacity:.17}, granary:{silver:6,weeks:3,store:.50,capacity:.13},
      taxOffice:{silver:7,weeks:3,tax:.15}, canalToll:{silver:10,weeks:4,tax:.25},
      arsenal:{silver:10,weeks:4,recruitDiscount:.15}, garrisonOffice:{silver:5,weeks:2,people:750,capacity:.07},
      academy:{silver:6,weeks:3,peace:5,candidates:1}, relay:{silver:4,weeks:2,march:1},
    },
    // 府京定位生效期和发令后的冷却，均按周计算。
    focus:{silver:8,weeks:2,cooldown:8,granary:{grain:.20},
      military:{garrison:1,fort:15,peace:-3}, trade:{tax:.20}, culture:{candidates:1}},
    // 全国项目的银两、周数和本阶段竣工收益。
    projects:{canal:{silver:24,weeks:8}, frontier:{silver:28,weeks:8,fort:40}, capital:{silver:20,weeks:6,fort:30,peace:5}},
    // 南直隶新增城址的基础城防和月税。月税并入全国初一结算。
    southern:{xuzhou:{fort:2,tax:.8},huaian:{fort:2,tax:1.3},nanjing:{fort:5,tax:2.0}},
    // 等级丁口乘以地形系数和建筑容量。每月消化超额丁口的 2.5%，旧档不会突然减到上限。
    population:{terrain:{plain:1.18,hill:1.06,mount:.92,steppe:1.02,desert:.88,plateau:.94,sea:1},
      excessDecline:.025},
    // 每月按丁口生产和消耗粮食，按盈余增长丁口。围城靠既有储粮度日。
    grain:{storePerPerson:.22,initialFill:.60,harvestPerPerson:.046,foodPerPerson:.025,
      surplusToPeople:.82,famineLoss:.018,siegeLoss:.01,disasterHarvest:.50,disasterWeeks:8,disasterLoss:.015,
      // 原版饥荒年起，陕西与山西在这几个月沿用地方旱灾的减产和损耗。
      famineMonths:[6,7,8,9] as readonly number[],
      captureLoss:.08,sackLoss:.22,sackPeace:12},
    // 安定为 0–100。每月向地方目标靠拢 15%，灾害和战事的直接扣减照旧。
    peace:{initial:64,adjustment:.15,low:30,lowTax:.5,revolt:15,revoltChance:.18,revoltSoldiers:1800,
      revoltPeopleLoss:1800,capture:-15,siege:-2,disaster:-4,shortage:-2,relief:8,reliefSilver:5,reliefGrain:1200},
    // 每点政提高目标安定 0.1。旧日志保留每点政每月直接加 0.025 的算法。
    governor:{skills:{capital:55,local:46,experienced:60,senior:72,entry:40},
      outputPerPoint:.0015,workPerPoint:.003,peaceTargetPerPoint:.10,legacyPeacePerPoint:.025,vacantFu:-.10,
      militaryFactor:.5,militaryPeace:-3,experience:{month:2,build:3,relief:3,level:12}},
    // 地方城防点换算为原围城系数，加固只增量影响该系数。
    fortPointFactor:.1,
    // 书院争议通过已有的东林标记、书院数量和每周概率判断。
    academy:{influenceCount:3,debateChance:.12},
    // 每次殿试的基础地方官候选数，书院和文枢在此基础上增加。
    examEntrants:1,
  },
} as const;

export const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(value, high));

// 每周结算的日数。
export const TURN_DAYS = 7;
