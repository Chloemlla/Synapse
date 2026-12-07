import { useCallback, useState } from 'react';
import BilibiliExtensionConfigSection from './BilibiliExtensionConfigSection';

/** 折叠状态自己管（与其它自包含分区一致），配置读写逻辑全在 BilibiliExtensionConfigSection 里。 */
export default function SelfContainedBilibiliExtensionConfigSection({ prefersReducedMotion }: { prefersReducedMotion?: boolean | null }) {
  const [isOpen, setIsOpen] = useState(false);
  const toggle = useCallback(() => setIsOpen((value) => !value), []);
  return (
    <BilibiliExtensionConfigSection
      isOpen={isOpen}
      onToggle={toggle}
      prefersReducedMotion={prefersReducedMotion}
    />
  );
}
