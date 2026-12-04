import React from 'react';
import {
    CheckIcon,
    ChevronDownIcon,
    CubeIcon,
    DownloadIcon,
    ExclamationIcon,
    ExternalLinkIcon,
    EyeIcon,
    EyeOffIcon,
    RefreshIcon,
    SearchIcon,
    SparklesIcon,
    TrashIcon,
} from '@heroicons/react/outline';

// Stock Pterodactyl ships heroicons v1; these keep the size prop the installer uses.
type IconProps = { size?: number; className?: string };
type HeroIcon = (props: React.ComponentProps<'svg'>) => JSX.Element;

const sized =
    (Icon: HeroIcon) =>
    ({ size = 16, className }: IconProps) =>
        <Icon width={size} height={size} className={className} aria-hidden />;

export const Check = sized(CheckIcon);
export const ChevronDown = sized(ChevronDownIcon);
export const Download = sized(DownloadIcon);
export const ExternalLink = sized(ExternalLinkIcon);
export const Loader2 = sized(RefreshIcon);
export const Package = sized(CubeIcon);
export const Power = sized(EyeIcon);
export const PowerOff = sized(EyeOffIcon);
export const RefreshCw = sized(RefreshIcon);
export const Search = sized(SearchIcon);
export const Sparkles = sized(SparklesIcon);
export const Trash2 = sized(TrashIcon);
export const TriangleAlert = sized(ExclamationIcon);
