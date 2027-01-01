import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useAuth } from '../../hooks/useAuth';
import { isSuperAdmin } from '../../utils/rbac';
import { useLottery } from '../../hooks/useLottery';
import {
  LotteryPrize, LotteryRound, LotteryT0Report, LotteryT1Report, LotteryPresentationBlock,
  LotteryPresentationBlockType, LotteryAbVariantStats, LotteryRiskMetrics,
} from '../../types/lottery';
import * as lotteryApi from '../../api/lottery';
import { useNotification } from '../shared/Notification';
import { useConfirm } from '../confirm/ConfirmDialogProvider';
import { getBackendErrorMessage } from '../../utils/backendError';
import { deleteAllRounds } from '../../api/lottery';
import { FaBullseye, FaChartBar, FaDice, FaList, FaLock } from 'react-icons/fa';
import { studioDangerButtonClassName, studioPanelClassName } from '../studioTheme';
import { cn } from '../../utils/cn';

const PRIZE_CATEGORY_LABELS: Record<string, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗',
  legendary: '传说',
};

const PRESENTATION_BLOCK_LABELS: Record<LotteryPresentationBlockType, string> = {
  text: '文案',
  image: '图片',
  button: '按钮',
  countdown: '倒计时',
  prizeGrid: '奖品格',
  spacer: '间隔',
};


// 创建轮次表单组件
const CreateRoundForm: React.FC<{ onSuccess: () => void }> = ({ onSuccess }) => {
  const reducedMotion = useReducedMotion();
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    startTime: '',
    endTime: '',
    maxDrawsPerUser: 1,
    chanceCost: 0,
    guaranteeEveryDraws: 0,
    guaranteeCategory: 'epic' as 'common' | 'rare' | 'epic' | 'legendary',
    softStartsAfterDraws: 0,
    softStep: 0.05,
    softCategory: 'epic' as 'common' | 'rare' | 'epic' | 'legendary',
    pityIncrement: 0,
    pityMaxBonus: 0,
    budgetMaxTotalValue: 0,
    budgetWarningRatio: 0.8,
    abEnabled: false,
    abVariants: [{ key: 'A', weight: 1, chanceCost: 0 }] as Array<{ key: string; weight: number; chanceCost: number }>,
    prizes: [] as LotteryPrize[]
  });
  const [loading, setLoading] = useState(false);

  const addPrize = () => {
    const newPrize: LotteryPrize = {
      id: Date.now().toString(),
      name: '',
      description: '',
      value: 0,
      probability: 0.1,
      quantity: 1,
      remaining: 1,
      category: 'common'
    };
    setFormData(prev => ({
      ...prev,
      prizes: [...prev.prizes, newPrize]
    }));
  };

  const updatePrize = (index: number, field: keyof LotteryPrize, value: any) => {
    setFormData(prev => ({
      ...prev,
      prizes: prev.prizes.map((prize, i) => 
        i === index ? { ...prize, [field]: value } : prize
      )
    }));
  };

  const removePrize = (index: number) => {
    setFormData(prev => ({
      ...prev,
      prizes: prev.prizes.filter((_, i) => i !== index)
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.prizes.length === 0) {
      setNotification({ message: '请至少添加一个奖品', type: 'error' });
      return;
    }

    setLoading(true);
    try {
      const payload = {
        name: formData.name,
        description: formData.description,
        startTime: formData.startTime,
        endTime: formData.endTime,
        maxDrawsPerUser: formData.maxDrawsPerUser,
        chanceCost: formData.chanceCost,
        ...(formData.guaranteeEveryDraws >= 1
          ? { guarantee: { everyDraws: formData.guaranteeEveryDraws, category: formData.guaranteeCategory } }
          : {}),
        ...(formData.softStep > 0
          ? {
              softGuarantee: {
                startsAfterDraws: formData.softStartsAfterDraws,
                step: formData.softStep,
                category: formData.softCategory,
              },
            }
          : {}),
        ...(formData.pityIncrement > 0
          ? { pseudoRandom: { increment: formData.pityIncrement, maxBonus: formData.pityMaxBonus } }
          : {}),
        ...(formData.budgetMaxTotalValue > 0
          ? { budget: { maxTotalValue: formData.budgetMaxTotalValue, warningRatio: formData.budgetWarningRatio } }
          : {}),
        ...(formData.abEnabled && formData.abVariants.length > 0
          ? {
              abTest: {
                enabled: true,
                variants: formData.abVariants.map((variant) => ({
                  key: variant.key,
                  weight: variant.weight,
                  ...(variant.chanceCost > 0 ? { chanceCost: variant.chanceCost } : {}),
                })),
              },
            }
          : {}),
        prizes: formData.prizes,
      };
      const result = await lotteryApi.createLotteryRound(payload);
      setNotification({ message: '抽奖轮次创建成功', type: 'success' });
      if (result.warning) {
        setNotification({ message: `后端已自动修正部分数据：${result.warning}`, type: 'warning' });
      }
      // 创建成功后询问是否保留表单（保留 / 清空是两个动作，不是「是/否」）。
      const keepForm = await confirm({
        title: '保留当前表单内容？',
        description: '选择「保留」可以基于刚才的内容继续创建下一轮；选择「清空表单」则重置为初始值。',
        confirmLabel: '保留',
        cancelLabel: '清空表单',
      });
      if (!keepForm) {
        setFormData({
          name: '',
          description: '',
          startTime: '',
          endTime: '',
          maxDrawsPerUser: 1,
          chanceCost: 0,
          guaranteeEveryDraws: 0,
          guaranteeCategory: 'epic',
          softStartsAfterDraws: 0,
          softStep: 0.05,
          softCategory: 'epic',
          pityIncrement: 0,
          pityMaxBonus: 0,
          budgetMaxTotalValue: 0,
          budgetWarningRatio: 0.8,
          abEnabled: false,
          abVariants: [{ key: 'A', weight: 1, chanceCost: 0 }],
          prizes: []
        });
      }
      onSuccess();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '创建失败'), type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      className={cn(studioPanelClassName, "p-4")}
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      <h3 className="text-lg font-semibold text-slate-800 mb-4 flex items-center gap-2">
        <FaBullseye className="shrink-0" aria-hidden />
        创建抽奖轮次
      </h3>
      
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-2">
            轮次名称
          </label>
          <input
            type="text"
            value={formData.name}
            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
            className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            required
          />
        </div>

        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-2">
            描述
          </label>
          <textarea
            value={formData.description}
            onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
            className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            rows={3}
            required
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">
              开始时间
            </label>
            <input
              type="datetime-local"
              value={formData.startTime}
              onChange={(e) => setFormData(prev => ({ ...prev, startTime: e.target.value }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">
              结束时间
            </label>
            <input
              type="datetime-local"
              value={formData.endTime}
              onChange={(e) => setFormData(prev => ({ ...prev, endTime: e.target.value }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              required
            />
          </div>
        </div>

        {/* 多次抽奖 / 机会成本 / 硬保底 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">每人可抽次数</label>
            <input
              type="number"
              min={1}
              max={1000}
              value={formData.maxDrawsPerUser}
              onChange={(e) => setFormData(prev => ({ ...prev, maxDrawsPerUser: Math.max(1, parseInt(e.target.value) || 1) }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            />
            <p className="mt-1 text-xs text-slate-500">默认 1 次；大于 1 后可多次抽取（受库存与机会限制）。</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">每次消耗机会</label>
            <input
              type="number"
              min={0}
              max={100000}
              value={formData.chanceCost}
              onChange={(e) => setFormData(prev => ({ ...prev, chanceCost: Math.max(0, parseInt(e.target.value) || 0) }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            />
            <p className="mt-1 text-xs text-slate-500">0 = 免费抽（不检查机会余额）。</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">硬保底（每 N 抽必出）</label>
            <input
              type="number"
              min={0}
              max={100000}
              value={formData.guaranteeEveryDraws}
              onChange={(e) => setFormData(prev => ({ ...prev, guaranteeEveryDraws: Math.max(0, parseInt(e.target.value) || 0) }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            />
            <p className="mt-1 text-xs text-slate-500">0 = 不启用；否则每抽满 N 次至少出右侧稀有度。</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">保底稀有度</label>
            <select
              value={formData.guaranteeCategory}
              onChange={(e) => setFormData(prev => ({ ...prev, guaranteeCategory: e.target.value as typeof prev.guaranteeCategory }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            >
              <option value="common">普通</option>
              <option value="rare">稀有</option>
              <option value="epic">史诗</option>
              <option value="legendary">传说</option>
            </select>
          </div>
        </div>

        {/* 软保底 / 伪随机平滑补偿 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">软保底：第几抽后开始</label>
            <input
              type="number"
              min={0}
              max={100000}
              value={formData.softStartsAfterDraws}
              onChange={(e) => setFormData(prev => ({ ...prev, softStartsAfterDraws: Math.max(0, parseInt(e.target.value) || 0) }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            />
            <p className="mt-1 text-xs text-slate-500">软保底步长 &gt; 0 时才生效。</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">软保底：每抽概率增量</label>
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              value={formData.softStep}
              onChange={(e) => setFormData(prev => ({ ...prev, softStep: Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)) }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            />
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">软保底稀有度</label>
            <select
              value={formData.softCategory}
              onChange={(e) => setFormData(prev => ({ ...prev, softCategory: e.target.value as typeof prev.softCategory }))}
              className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
            >
              <option value="common">普通</option>
              <option value="rare">稀有</option>
              <option value="epic">史诗</option>
              <option value="legendary">传说</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">平滑补偿：未命中增量 / 上限</label>
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={formData.pityIncrement}
                onChange={(e) => setFormData(prev => ({ ...prev, pityIncrement: Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)) }))}
                className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              />
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={formData.pityMaxBonus}
                onChange={(e) => setFormData(prev => ({ ...prev, pityMaxBonus: Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)) }))}
                className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">未命中累加、命中重置（增量 &gt; 0 时启用）。</p>
          </div>
          <div>
            <label className="block text-sm font-semibold text-slate-700 mb-2">预算熔断：最高中奖价值 / 预警比例</label>
            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                value={formData.budgetMaxTotalValue}
                onChange={(e) => setFormData(prev => ({ ...prev, budgetMaxTotalValue: Math.max(0, parseInt(e.target.value) || 0) }))}
                className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              />
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={formData.budgetWarningRatio}
                onChange={(e) => setFormData(prev => ({ ...prev, budgetWarningRatio: Math.min(1, Math.max(0, parseFloat(e.target.value) || 0)) }))}
                className="w-full px-3 py-2 border-2 border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-slate-300 transition-all"
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">0 = 不启用；触及上限时本轮自动停用。</p>
          </div>
        </div>

        {/* AB 测试变体（可选） */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={formData.abEnabled}
              onChange={(e) => setFormData(prev => ({ ...prev, abEnabled: e.target.checked }))}
            />
            启用 AB 测试（按用户哈希稳定分配变体）
          </label>
          {formData.abEnabled && (
            <div className="mt-3 space-y-2">
              {formData.abVariants.map((variant, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <input
                    className="w-24 rounded-2xl border border-slate-200 px-2 py-1 text-sm"
                    placeholder="变体 key"
                    value={variant.key}
                    onChange={(e) => setFormData(prev => ({ ...prev, abVariants: prev.abVariants.map((item, i) => i === index ? { ...item, key: e.target.value } : item) }))}
                  />
                  <input
                    type="number"
                    min={1}
                    className="w-24 rounded-2xl border border-slate-200 px-2 py-1 text-sm"
                    placeholder="权重"
                    value={variant.weight}
                    onChange={(e) => setFormData(prev => ({ ...prev, abVariants: prev.abVariants.map((item, i) => i === index ? { ...item, weight: Math.max(1, parseInt(e.target.value) || 1) } : item) }))}
                  />
                  <input
                    type="number"
                    min={0}
                    className="w-28 rounded-2xl border border-slate-200 px-2 py-1 text-sm"
                    placeholder="机会成本覆盖"
                    value={variant.chanceCost}
                    onChange={(e) => setFormData(prev => ({ ...prev, abVariants: prev.abVariants.map((item, i) => i === index ? { ...item, chanceCost: Math.max(0, parseInt(e.target.value) || 0) } : item) }))}
                  />
                  <button
                    type="button"
                    onClick={() => setFormData(prev => ({ ...prev, abVariants: prev.abVariants.filter((_, i) => i !== index) }))}
                    className="rounded-2xl border border-rose-200 px-2 py-1 text-xs text-rose-700"
                  >
                    删除
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setFormData(prev => ({ ...prev, abVariants: [...prev.abVariants, { key: String.fromCharCode(65 + prev.abVariants.length), weight: 1, chanceCost: 0 }] }))}
                className="rounded-2xl border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700"
              >
                + 添加变体
              </button>
            </div>
          )}
        </div>

        <div>
          <div className="flex justify-between items-center mb-3">
            <label className="block text-sm font-semibold text-slate-700">
              奖品列表
            </label>
            <motion.button
              type="button"
              onClick={addPrize}
              className="px-4 py-2 bg-slate-900 text-white rounded-2xl hover:bg-slate-800 transition font-medium"
              whileTap={{ scale: 0.95 }}
            >
              添加奖品
            </motion.button>
          </div>
          
          <div className="space-y-3">
            {formData.prizes.map((prize, index) => (
              <motion.div 
                key={prize.id} 
                className="border-2 border-slate-200 rounded-2xl p-4 bg-slate-50/80"
                initial={reducedMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
              >
                <div className="flex justify-between items-center mb-3">
                  <h4 className="font-medium text-slate-800">奖品 {index + 1}</h4>
                  <motion.button
                    type="button"
                    onClick={() => removePrize(index)}
                    className="text-rose-500 hover:text-rose-700 transition-colors"
                    whileTap={{ scale: 0.95 }}
                  >
                    删除
                  </motion.button>
                </div>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">名称</label>
                    <input
                      type="text"
                      value={prize.name}
                      onChange={(e) => updatePrize(index, 'name', e.target.value)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">描述</label>
                    <input
                      type="text"
                      value={prize.description}
                      onChange={(e) => updatePrize(index, 'description', e.target.value)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">价值 (¥)</label>
                    <input
                      type="number"
                      value={prize.value}
                      onChange={(e) => updatePrize(index, 'value', parseFloat(e.target.value) || 0)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                      min="0"
                      step="0.01"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">概率 (0-1)</label>
                    <input
                      type="number"
                      value={prize.probability}
                      onChange={(e) => updatePrize(index, 'probability', parseFloat(e.target.value) || 0)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                      min="0"
                      max="1"
                      step="0.01"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">数量</label>
                    <input
                      type="number"
                      value={prize.quantity}
                      onChange={(e) => updatePrize(index, 'quantity', parseInt(e.target.value) || 1)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                      min="1"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">稀有度</label>
                    <select
                      value={prize.category}
                      onChange={(e) => updatePrize(index, 'category', e.target.value)}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                    >
                      <option value="common">普通</option>
                      <option value="rare">稀有</option>
                      <option value="epic">史诗</option>
                      <option value="legendary">传说</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm text-slate-600 mb-1">履约方式</label>
                    <select
                      value={prize.fulfillment?.type ?? ''}
                      onChange={(e) => {
                        const type = e.target.value;
                        updatePrize(index, 'fulfillment', type ? { ...(prize.fulfillment ?? {}), type } : undefined);
                      }}
                      className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                    >
                      <option value="">不发奖 / 不履约</option>
                      <option value="virtual">虚拟直充</option>
                      <option value="code">卡密</option>
                      <option value="physical">实物邮寄</option>
                    </select>
                  </div>
                  {prize.fulfillment && (
                    <div>
                      <label className="block text-sm text-slate-600 mb-1">履约渠道 / 折现价值</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={prize.fulfillment.provider ?? ''}
                          onChange={(e) => updatePrize(index, 'fulfillment', { ...prize.fulfillment, provider: e.target.value })}
                          placeholder="provider"
                          className="w-full px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                        />
                        <input
                          type="number"
                          min={0}
                          value={prize.fulfillment.redeemValue ?? ''}
                          onChange={(e) =>
                            updatePrize(index, 'fulfillment', {
                              ...prize.fulfillment,
                              redeemValue: e.target.value === '' ? undefined : Number(e.target.value),
                            })
                          }
                          placeholder="折现"
                          className="w-24 px-2 py-1 border border-slate-300 rounded text-sm focus:outline-none focus:ring-1 focus:ring-slate-300"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            ))}
          </div>
        </div>

        <motion.button
          type="submit"
          disabled={loading}
          className="w-full bg-slate-900 text-white py-3 px-4 rounded-2xl hover:bg-slate-800 disabled:bg-slate-400 transition font-medium"
          whileTap={{ scale: 0.95 }}
        >
          {loading ? '创建中...' : '创建轮次'}
        </motion.button>
      </form>
    </motion.div>
  );
};

// 轮次管理组件
const RoundManagement: React.FC<{ rounds: LotteryRound[]; onRefresh: () => void }> = ({ rounds, onRefresh }) => {
  const reducedMotion = useReducedMotion();
  const { setNotification } = useNotification();
  const confirm = useConfirm();
  const [loading, setLoading] = useState<string | null>(null);
  const [editingPresentationId, setEditingPresentationId] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<LotteryPresentationBlock[]>([]);
  const [savingPresentation, setSavingPresentation] = useState(false);
  const [abStats, setAbStats] = useState<Record<string, LotteryAbVariantStats[]>>({});

  const openPresentationEditor = (round: LotteryRound) => {
    setEditingPresentationId(round.id);
    setBlocks((round.presentation?.blocks ?? []).map((block) => ({ ...block, props: { ...(block.props ?? {}) } })));
  };
  const addBlock = (type: LotteryPresentationBlockType) =>
    setBlocks((prev) => [...prev, { id: `blk_${Date.now()}_${prev.length}`, type }]);
  const patchBlock = (id: string, patch: Record<string, unknown>) =>
    setBlocks((prev) => prev.map((block) => (block.id === id ? { ...block, props: { ...(block.props ?? {}), ...patch } } : block)));
  const moveBlock = (index: number, delta: number) =>
    setBlocks((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  const removeBlock = (id: string) => setBlocks((prev) => prev.filter((block) => block.id !== id));

  const savePresentation = async (roundId: string) => {
    setSavingPresentation(true);
    try {
      await lotteryApi.updateRoundPresentation(roundId, { blocks });
      setNotification({ message: '活动页面配置已保存', type: 'success' });
      setEditingPresentationId(null);
      onRefresh();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '保存失败'), type: 'error' });
    } finally {
      setSavingPresentation(false);
    }
  };

  const loadAbStats = async (roundId: string) => {
    try {
      const stats = await lotteryApi.getAbStats(roundId);
      setAbStats((prev) => ({ ...prev, [roundId]: stats }));
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '获取 AB 统计失败'), type: 'error' });
    }
  };

  // 防御性处理，确保 rounds 一定为数组
  const safeRounds = Array.isArray(rounds) ? rounds : [];

  const handleResetRound = async (roundId: string) => {
    const ok = await confirm({
      title: '重置这个轮次？',
      description: '该轮次的全部参与者与获奖记录会被清空，且不可恢复。',
      tone: 'danger',
      confirmLabel: '重置轮次',
    });
    if (!ok) {
      return;
    }

    setLoading(roundId);
    try {
      await lotteryApi.resetRound(roundId);
      setNotification({ message: '轮次重置成功', type: 'success' });
      onRefresh();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '重置失败'), type: 'error' });
    } finally {
      setLoading(null);
    }
  };

  const handleToggleStatus = async (roundId: string, isActive: boolean) => {
    setLoading(roundId);
    try {
      await lotteryApi.updateRoundStatus(roundId, !isActive);
      setNotification({ message: '状态更新成功', type: 'success' });
      onRefresh();
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '更新失败'), type: 'error' });
    } finally {
      setLoading(null);
    }
  };

  return (
    <motion.div
      className={cn(studioPanelClassName, "p-4")}
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      <h3 className="text-lg font-semibold text-slate-800 mb-4 flex items-center gap-2">
        <FaChartBar className="text-lg text-slate-500" />
        轮次管理
      </h3>
      
      <div className="space-y-4">
        {safeRounds.map((round) => (
          <motion.div 
            key={round.id} 
            className="border-2 border-slate-200 rounded-2xl p-4 bg-slate-50/80"
            initial={reducedMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="flex justify-between items-start mb-3">
              <div>
                <h4 className="font-bold text-lg text-slate-800">{round.name}</h4>
                <p className="text-slate-600 text-sm">{round.description}</p>
              </div>
              <div className={`px-2 py-1 rounded-full text-xs font-medium ${
                round.isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
              }`}>
                {round.isActive ? '活跃' : '非活跃'}
              </div>
            </div>
            
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm text-slate-600 mb-3">
              <div>参与: {round.participants.length}</div>
              <div>中奖: {round.winners.length}</div>
              <div>奖品: {round.prizes.length}</div>
              <div>区块: {round.blockchainHeight}</div>
            </div>

            {/* 抽奖规则摘要（管理端拿完整数据） */}
            <div className="mb-3 flex flex-wrap gap-2 text-xs text-slate-600">
              <span className="rounded-full border border-slate-200 bg-white/70 px-2 py-0.5">每人 {round.maxDrawsPerUser ?? 1} 次</span>
              <span className="rounded-full border border-slate-200 bg-white/70 px-2 py-0.5">每次消耗 {round.chanceCost ?? 0} 次机会</span>
              {round.guarantee && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-700">
                  硬保底 每 {round.guarantee.everyDraws} 抽出{PRIZE_CATEGORY_LABELS[round.guarantee.category] ?? round.guarantee.category}及以上
                </span>
              )}
              {round.softGuarantee && (
                <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-sky-700">
                  软保底 第 {round.softGuarantee.startsAfterDraws} 抽后每抽 +{Math.round((round.softGuarantee.step ?? 0) * 100)}%
                </span>
              )}
              {round.pseudoRandom && (
                <span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-violet-700">
                  平滑补偿 +{Math.round((round.pseudoRandom.increment ?? 0) * 100)}%/未命中，上限 {Math.round((round.pseudoRandom.maxBonus ?? 0) * 100)}%
                </span>
              )}
            </div>
            
            <div className="flex flex-wrap gap-2">
              <motion.button type="button"
                onClick={() => handleToggleStatus(round.id, round.isActive)}
                disabled={loading === round.id}
                className="px-3 py-1 bg-slate-900 text-white rounded hover:bg-slate-800 disabled:bg-slate-400 text-sm font-medium"
                whileTap={{ scale: 0.95 }}
              >
                {loading === round.id ? '处理中...' : (round.isActive ? '停用' : '启用')}
              </motion.button>
              <motion.button type="button"
                onClick={() => handleResetRound(round.id)}
                disabled={loading === round.id}
                className={`${studioDangerButtonClassName} px-3 py-1 text-sm font-medium`}
                whileTap={{ scale: 0.95 }}
              >
                {loading === round.id ? '处理中...' : '重置'}
              </motion.button>
              <motion.button type="button"
                onClick={() => (editingPresentationId === round.id ? setEditingPresentationId(null) : openPresentationEditor(round))}
                className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium"
                whileTap={{ scale: 0.95 }}
              >
                {editingPresentationId === round.id ? '收起编辑器' : '编辑页面'}
              </motion.button>
              <motion.button type="button"
                onClick={() => { void loadAbStats(round.id); }}
                className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium"
                whileTap={{ scale: 0.95 }}
              >
                AB 统计
              </motion.button>
            </div>

            {abStats[round.id] && abStats[round.id].length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-600">
                {abStats[round.id].map((stat) => (
                  <span key={stat.key} className="rounded-full border border-slate-200 bg-white/70 px-2 py-0.5">
                    {stat.key}：抽 {stat.draws} / 中 {stat.wins}（{(stat.winRate * 100).toFixed(1)}%），价值 {stat.value}
                  </span>
                ))}
              </div>
            )}

            {editingPresentationId === round.id && (
              <div className="mt-3 rounded-2xl border border-slate-200 bg-white/70 p-3">
                <div className="mb-2 flex flex-wrap gap-2">
                  {(Object.keys(PRESENTATION_BLOCK_LABELS) as LotteryPresentationBlockType[]).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => addBlock(type)}
                      className="rounded-2xl border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      + {PRESENTATION_BLOCK_LABELS[type]}
                    </button>
                  ))}
                </div>
                <div className="space-y-2">
                  {blocks.length === 0 && <div className="text-xs text-slate-400">还没有区块，点上面的按钮添加。</div>}
                  {blocks.map((block, index) => (
                    <div key={block.id} className="rounded-2xl border border-slate-200 bg-white p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="font-semibold">{PRESENTATION_BLOCK_LABELS[block.type] ?? block.type}</span>
                        <div className="flex gap-1">
                          <button type="button" onClick={() => moveBlock(index, -1)} className="rounded border border-slate-300 px-1.5 py-0.5">↑</button>
                          <button type="button" onClick={() => moveBlock(index, 1)} className="rounded border border-slate-300 px-1.5 py-0.5">↓</button>
                          <button type="button" onClick={() => removeBlock(block.id)} className="rounded border border-rose-200 px-1.5 py-0.5 text-rose-700">删除</button>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(block.type === 'text' || block.type === 'button' || block.type === 'countdown') && (
                          <input
                            className="min-w-[10rem] flex-1 rounded-2xl border border-slate-200 px-2 py-1 text-xs"
                            placeholder="文案"
                            value={String(block.props?.text ?? block.props?.label ?? '')}
                            onChange={(e) => patchBlock(block.id, block.type === 'text' ? { text: e.target.value } : { label: e.target.value })}
                          />
                        )}
                        {(block.type === 'image' || block.type === 'button') && (
                          <input
                            className="min-w-[10rem] flex-1 rounded-2xl border border-slate-200 px-2 py-1 text-xs"
                            placeholder={block.type === 'image' ? '图片地址' : '跳转地址（可选）'}
                            value={String(block.type === 'image' ? block.props?.src ?? '' : block.props?.href ?? '')}
                            onChange={(e) => patchBlock(block.id, block.type === 'image' ? { src: e.target.value } : { href: e.target.value })}
                          />
                        )}
                        {block.type === 'countdown' && (
                          <input
                            className="min-w-[10rem] flex-1 rounded-2xl border border-slate-200 px-2 py-1 text-xs"
                            placeholder="截止时间（ISO，如 2026-11-01T00:00:00Z）"
                            value={String(block.props?.target ?? '')}
                            onChange={(e) => patchBlock(block.id, { target: e.target.value })}
                          />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => { void savePresentation(round.id); }}
                  disabled={savingPresentation}
                  className="mt-3 rounded-2xl bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 disabled:bg-slate-400"
                >
                  {savingPresentation ? '保存中...' : '保存页面配置'}
                </button>
              </div>
            )}
          </motion.div>
        ))}
        
        {safeRounds.length === 0 && (
          <div className="text-center text-slate-500 py-8">
            <svg className="w-12 h-12 mx-auto mb-4 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
            暂无抽奖轮次
          </div>
        )}
      </div>
    </motion.div>
  );
};

// 实时风控大盘（仅超管）
const RiskDashboardPanel: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const [metrics, setMetrics] = useState<LotteryRiskMetrics | null>(null);

  const load = useCallback(async () => {
    try {
      setMetrics(await lotteryApi.getRiskDashboard());
    } catch {
      // 大盘拉取失败不打扰运营；下次轮询会重试。
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 10_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <motion.div
      className={cn(studioPanelClassName, 'p-4')}
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold text-slate-800">
        <FaChartBar className="text-lg text-slate-500" />
        实时风控大盘
      </h3>
      {!metrics ? (
        <div className="text-sm text-slate-500">加载中...</div>
      ) : (
        <div className="space-y-3 text-sm text-slate-700">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white/70 p-3">
              <div className="text-xl font-semibold">{metrics.decisions.allow}</div>
              <div className="text-xs text-slate-500">放行</div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
              <div className="text-xl font-semibold text-amber-700">{metrics.decisions.soft}</div>
              <div className="text-xs text-amber-700">静默降级</div>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3">
              <div className="text-xl font-semibold text-rose-700">{metrics.decisions.block}</div>
              <div className="text-xs text-rose-700">硬拦截</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white/70 p-3">
              <div className="text-xl font-semibold">{metrics.windows.users}</div>
              <div className="text-xs text-slate-500">活跃用户窗口</div>
            </div>
          </div>
          <div className="text-xs text-slate-500">
            阈值：软 {metrics.thresholds.soft} / 硬 {metrics.thresholds.block}；风控{metrics.enabled ? '已启用' : '已关闭'}
            ；指纹窗口 {metrics.windows.fingerprints}，IP 窗口 {metrics.windows.ips}
          </div>
          {metrics.recent.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-auto pr-1 text-xs text-slate-600">
              {metrics.recent.slice(0, 20).map((event, index) => (
                <li key={`${event.at}-${index}`} className="flex items-center justify-between gap-2 rounded-2xl bg-white/70 px-2 py-1">
                  <span className="truncate">
                    {new Date(event.at).toLocaleTimeString()} · {event.reasons.join('，') || '命中阈值'}
                  </span>
                  <span className={event.level === 'block' ? 'text-rose-700' : 'text-amber-700'}>{event.score}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </motion.div>
  );
};

// 发放抽奖机会（仅超管；接口与审计已在后端就绪）
const GrantChancesPanel: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const { setNotification } = useNotification();
  const [targetUserId, setTargetUserId] = useState('');
  const [amount, setAmount] = useState(1);
  const [assetAmount, setAssetAmount] = useState(100);
  const [granting, setGranting] = useState(false);
  const [grantingAssets, setGrantingAssets] = useState(false);

  const handleGrant = async () => {
    const trimmed = targetUserId.trim();
    if (!trimmed || amount < 1) {
      setNotification({ message: '请填写用户 ID 与正整数数量', type: 'warning' });
      return;
    }
    setGranting(true);
    try {
      const result = await lotteryApi.grantChances(trimmed, amount);
      setNotification({ message: `已发放 ${amount} 次机会，当前余额 ${result.balance} 次`, type: 'success' });
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '发放失败'), type: 'error' });
    } finally {
      setGranting(false);
    }
  };

  const handleGrantAssets = async () => {
    const trimmed = targetUserId.trim();
    if (!trimmed || assetAmount < 1) {
      setNotification({ message: '请填写用户 ID 与正整数积分', type: 'warning' });
      return;
    }
    setGrantingAssets(true);
    try {
      const result = await lotteryApi.grantAssets(trimmed, assetAmount);
      setNotification({ message: `已发放 ${assetAmount} 积分，当前余额 ${result.balance} 积分`, type: 'success' });
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '发放积分失败'), type: 'error' });
    } finally {
      setGrantingAssets(false);
    }
  };

  return (
    <motion.div
      className={cn(studioPanelClassName, 'p-4')}
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold text-slate-800">
        <FaDice className="text-lg text-slate-500" />
        发放抽奖机会
      </h3>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="md:col-span-2">
          <label className="mb-2 block text-sm font-semibold text-slate-700">用户 ID</label>
          <input
            type="text"
            value={targetUserId}
            onChange={(e) => setTargetUserId(e.target.value)}
            placeholder="填写要发放机会的用户 ID"
            className="w-full rounded-2xl border-2 border-slate-200 px-3 py-2 transition-all focus:outline-none focus:ring-2 focus:ring-slate-300"
          />
        </div>
        <div>
          <label className="mb-2 block text-sm font-semibold text-slate-700">数量</label>
          <input
            type="number"
            min={1}
            max={100000}
            value={amount}
            onChange={(e) => setAmount(Math.max(1, parseInt(e.target.value) || 1))}
            className="w-full rounded-2xl border-2 border-slate-200 px-3 py-2 transition-all focus:outline-none focus:ring-2 focus:ring-slate-300"
          />
        </div>
      </div>
      <motion.button
        type="button"
        onClick={() => { void handleGrant(); }}
        disabled={granting}
        className="mt-4 rounded-2xl bg-slate-900 px-4 py-2 font-medium text-white transition hover:bg-slate-800 disabled:bg-slate-400"
        whileTap={{ scale: 0.95 }}
      >
        {granting ? '发放中...' : '发放机会'}
      </motion.button>

      <div className="mt-6 border-t border-slate-200 pt-4">
        <h4 className="mb-2 text-sm font-semibold text-slate-700">发放抽奖积分（用于兑换机会）</h4>
        <div className="flex flex-wrap items-end gap-3">
          <input
            type="number"
            min={1}
            max={10000000}
            value={assetAmount}
            onChange={(e) => setAssetAmount(Math.max(1, parseInt(e.target.value) || 1))}
            className="w-40 rounded-2xl border-2 border-slate-200 px-3 py-2 transition-all focus:outline-none focus:ring-2 focus:ring-slate-300"
          />
          <motion.button
            type="button"
            onClick={() => { void handleGrantAssets(); }}
            disabled={grantingAssets}
            className="rounded-2xl bg-slate-900 px-4 py-2 font-medium text-white transition hover:bg-slate-800 disabled:bg-slate-400"
            whileTap={{ scale: 0.95 }}
          >
            {grantingAssets ? '发放中...' : '发放积分'}
          </motion.button>
        </div>
      </div>
    </motion.div>
  );
};

// T+0 / T+1 对账面板
const ReconciliationPanel: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const { setNotification } = useNotification();
  const [t0, setT0] = useState<LotteryT0Report[] | null>(null);
  const [t1, setT1] = useState<LotteryT1Report | null>(null);
  const [loading, setLoading] = useState(false);

  const run = async () => {
    setLoading(true);
    try {
      const [t0Report, t1Report] = await Promise.all([
        lotteryApi.getT0Reconciliation(),
        lotteryApi.getT1Reconciliation(),
      ]);
      setT0(t0Report);
      setT1(t1Report);
      setNotification({ message: '对账完成', type: 'success' });
    } catch (error) {
      setNotification({ message: getBackendErrorMessage(error, '对账失败'), type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const t0Drift = (t0 ?? []).reduce((sum, report) => sum + report.driftPrizes, 0);

  return (
    <motion.div
      className={cn(studioPanelClassName, 'p-4')}
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold text-slate-800">
        <FaChartBar className="text-lg text-slate-500" />
        库存与价值对账
      </h3>
      <motion.button
        type="button"
        onClick={() => { void run(); }}
        disabled={loading}
        className="rounded-2xl bg-slate-900 px-4 py-2 font-medium text-white transition hover:bg-slate-800 disabled:bg-slate-400"
        whileTap={{ scale: 0.95 }}
      >
        {loading ? '对账中...' : '运行对账（T+0 / T+1）'}
      </motion.button>

      {t0 && (
        <div className="mt-4 text-sm text-slate-700">
          <div>T+0：{t0.length} 个轮次，{t0Drift} 个奖品存在库存偏差。</div>
          {t0Drift > 0 && (
            <ul className="mt-2 list-disc pl-5 text-xs text-rose-600">
              {t0.flatMap((report) =>
                report.prizes
                  .filter((prize) => prize.drift !== 0)
                  .map((prize) => (
                    <li key={`${report.roundId}-${prize.prizeId}`}>
                      {report.roundName} / {prize.name}：DB 剩余 {prize.dbRemaining}，应剩 {prize.expectedRemaining}（偏差 {prize.drift}）
                    </li>
                  )),
              )}
            </ul>
          )}
          {t1 && (
            <div className="mt-2">
              T+1：中奖记录价值 {t1.winnerTotalValue}，用户累计价值 {t1.userTotalValue}，偏差 {t1.valueDrift}
              {t1.mismatchedUsers.length > 0 && `（${t1.mismatchedUsers.length} 个用户不一致）`}
              {typeof t1.dailyWinnerValue === 'number' && (
                <div className="mt-1 text-xs text-slate-500">
                  当日（{t1.date}）发放价值 {t1.dailyWinnerValue}
                  {t1.external
                    ? ` / 外部财务流水 ${t1.external.totalValue}（偏差 ${t1.externalDrift ?? 0}）`
                    : ' / 未配置外部财务源'}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
};

// 主管理员组件
const LotteryAdmin: React.FC = () => {
  const reducedMotion = useReducedMotion();
  const { user } = useAuth();
  const { allRounds, fetchAllRounds } = useLottery();
  const [activeTab, setActiveTab] = useState<'create' | 'manage'>('create');
  const { setNotification } = useNotification();
  const confirm = useConfirm();

  // 检查超级管理员权限
  if (!user || !isSuperAdmin(user.role)) {
    return (
      <motion.div 
        className="space-y-6"
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
      >
        <motion.div 
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 sm:p-6"
          initial={reducedMotion ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
        >
          <h2 className="text-2xl font-bold text-rose-700 mb-3 flex items-center gap-2">
            <FaLock className="shrink-0" aria-hidden />
            访问被拒绝
          </h2>
          <div className="text-slate-600 space-y-2">
            <p>你不是管理员，禁止访问！请用管理员账号登录后再来。</p>
            <div className="text-sm text-rose-500 italic">
              抽奖管理仅限管理员使用
            </div>
          </div>
        </motion.div>
      </motion.div>
    );
  }

  // 新增：一键删除所有轮次
  const handleDeleteAllRounds = async () => {
    const ok = await confirm({
      title: '删除所有抽奖轮次？',
      description: '全部轮次及其参与者、获奖记录都会被删除，且不可恢复。',
      tone: 'danger',
      confirmLabel: '全部删除',
    });
    if (!ok) return;
    try {
      await deleteAllRounds();
      setNotification({ message: '所有轮次已删除', type: 'success' });
      fetchAllRounds();
    } catch (err: any) {
      setNotification({ message: err?.message || '删除失败', type: 'error' });
    }
  };

  return (
    <motion.div 
      className="space-y-6"
      initial={reducedMotion ? false : { opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6 }}
    >
      {/* 标题和说明 */}
      <motion.div 
        className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 sm:p-6"
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
      >
        <h2 className="text-2xl font-bold text-slate-700 mb-3 flex items-center gap-2">
          <FaDice className="text-2xl text-slate-600" />
          抽奖管理
        </h2>
        <div className="text-slate-600 space-y-2">
          <p>管理抽奖轮次和奖品，包括创建、编辑、删除轮次和奖品管理。</p>
          <div className="flex items-start gap-2 text-sm">
            <div>
              <p className="font-semibold text-slate-700">功能说明：</p>
              <ul className="list-disc list-inside space-y-1 mt-1">
                <li>创建新的抽奖轮次</li>
                <li>管理轮次状态和奖品</li>
                <li>查看参与者和获奖者</li>
                <li>重置轮次数据</li>
                <li>删除所有轮次</li>
              </ul>
            </div>
          </div>
        </div>
      </motion.div>

      {/* 标签页切换 */}
      <motion.div 
        className={cn(studioPanelClassName, "p-4")}
        initial={reducedMotion ? false : { opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
            <FaList className="text-lg text-slate-500" />
            功能面板
          </h3>
          {activeTab === 'manage' && (
            <motion.button type="button"
              onClick={handleDeleteAllRounds}
              className={studioDangerButtonClassName}
              whileTap={{ scale: 0.95 }}
            >
              删除所有轮次
            </motion.button>
          )}
        </div>

        <div className="flex justify-center mb-6">
          <div className="bg-slate-100 rounded-2xl p-1">
            <motion.button type="button"
              onClick={() => setActiveTab('create')}
              className={`px-6 py-2 rounded-2xl transition-colors font-medium ${
                activeTab === 'create'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-800'
              }`}
              whileTap={{ scale: 0.95 }}
            >
              创建轮次
            </motion.button>
            <motion.button type="button"
              onClick={() => setActiveTab('manage')}
              className={`px-6 py-2 rounded-2xl transition-colors font-medium ${
                activeTab === 'manage'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-800'
              }`}
              whileTap={{ scale: 0.95 }}
            >
              轮次管理
            </motion.button>
          </div>
        </div>

        {/* 内容区域 */}
        <AnimatePresence mode="wait">
          {activeTab === 'create' ? (
            <motion.div
              key="create"
              initial={reducedMotion ? false : { opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.3 }}
            >
              <CreateRoundForm onSuccess={fetchAllRounds} />
            </motion.div>
          ) : (
            <motion.div
              key="manage"
              initial={reducedMotion ? false : { opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.3 }}
            >
              <RoundManagement rounds={allRounds} onRefresh={fetchAllRounds} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      <GrantChancesPanel />
      <RiskDashboardPanel />
      <ReconciliationPanel />
    </motion.div>
  );
}; 

export default LotteryAdmin; 