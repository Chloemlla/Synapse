import React from 'react';
import { Radar } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

export interface RadarDatum {
  label: string;
  correct: number;
  total: number;
}

/**
 * 五维掌握度雷达图。
 * 只画「正确率」一个序列：多画一条「平均分」会把学生的注意力从误概念拉回分数，
 * 而本作品的报告刻意不以分数为主语。
 */
export function TianshiRadar({ data }: { data: RadarDatum[] }) {
  const chartData = {
    labels: data.map((item) => item.label),
    datasets: [
      {
        label: '正确率',
        data: data.map((item) => (item.total ? Math.round((item.correct / item.total) * 100) : 0)),
        backgroundColor: 'rgba(190, 18, 60, 0.12)',
        borderColor: 'rgba(15, 23, 42, 0.85)',
        borderWidth: 2,
        pointBackgroundColor: 'rgba(190, 18, 60, 0.9)',
        pointBorderColor: '#ffffff',
        pointBorderWidth: 1.5,
        pointRadius: 3.5,
        pointHoverRadius: 5,
      },
    ],
  };

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      r: {
        min: 0,
        max: 100,
        ticks: { stepSize: 25, display: false },
        grid: { color: 'rgba(148, 163, 184, 0.28)' },
        angleLines: { color: 'rgba(148, 163, 184, 0.28)' },
        pointLabels: { color: '#334155', font: { size: 12 } },
      },
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: 'rgba(15, 23, 42, 0.92)',
        titleColor: '#f8fafc',
        bodyColor: '#f1f5f9',
        padding: 10,
        cornerRadius: 8,
        displayColors: false,
        callbacks: {
          label: (context: { dataIndex: number; raw: unknown; label: string }) => {
            const datum = data[context.dataIndex];
            const ratioText = datum ? `（${datum.correct}/${datum.total}）` : '';
            return `${context.label}：${String(context.raw)}%${ratioText}`;
          },
        },
      },
    },
  };

  return (
    <div className="h-64 w-full">
      <Radar data={chartData} options={options as never} />
    </div>
  );
}

export default TianshiRadar;
