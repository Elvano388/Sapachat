import { useEffect, useState } from 'react';
import { Bookmark, Users } from 'lucide-react';
import { getAvatarTone, getInitials } from '../lib/format';

interface AvatarProps {
  name: string;
  src?: string;
  seed?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  isGroup?: boolean;
  isSelf?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-8 h-8 text-xs',
  sm: 'w-10 h-10 text-sm',
  md: 'w-12 h-12 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

export function Avatar({
  name,
  src,
  seed,
  size = 'md',
  isOnline = false,
  isGroup = false,
  isSelf = false,
  className = '',
}: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [src]);
  const sizeClass = SIZE_CLASSES[size];

  const renderContent = () => {
    if (isSelf) {
      return (
        <div className={`${sizeClass} rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0`}>
          <Bookmark className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} />
        </div>
      );
    }
    if (isGroup && (!src || imgFailed)) {
      return (
        <div className={`${sizeClass} rounded-full bg-[#DFE5E7] dark:bg-[#374248] text-[#54656F] dark:text-[#D1D7DB] flex items-center justify-center shrink-0`}>
          <Users className={size === 'sm' ? 'w-4 h-4' : 'w-5 h-5'} />
        </div>
      );
    }
    if (src && !imgFailed) {
      return (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${sizeClass} rounded-full object-cover shrink-0 bg-[#DFE5E7] dark:bg-[#2A3942]`}
        />
      );
    }
    return (
      <div
        className={`${sizeClass} rounded-full flex items-center justify-center font-semibold shrink-0 ${getAvatarTone(
          seed || name
        )}`}
      >
        {getInitials(name)}
      </div>
    );
  };

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {renderContent()}
      {isOnline && (
        <span
          title="Online"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#00A884] ring-2 ring-white dark:ring-[#111B21]"
        />
      )}
    </div>
  );
}
