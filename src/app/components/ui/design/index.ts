// Design System — public API (barrel). Consolidates existing shadcn/Radix
// primitives plus the new composites behind ONE stable surface. Import from
// "ui/design" in future pages.
export { Button, type ButtonProps } from "./Button";
export { Badge, type BadgeProps } from "./Badge";
export { StatusBadge, type StatusBadgeProps, type Status } from "./StatusBadge";
export { IconButton, type IconButtonProps } from "./IconButton";
export { SearchBox, type SearchBoxProps } from "./SearchBox";
export { ProgressBar, type ProgressBarProps } from "./ProgressBar";
export { Spinner, type SpinnerProps } from "./Spinner";
export { Section, SectionHeader, type SectionProps, type SectionHeaderProps } from "./Section";
export { PageHeader, type PageHeaderProps } from "./PageHeader";
export { OptionCard, type OptionCardProps } from "./OptionCard";
export { Field, type FieldProps } from "./Field";
export { MetricTile, type MetricTileProps } from "./MetricTile";

// Re-exported shadcn/Radix primitives (canonical implementations — do not fork).
export { Input } from "../input";
export { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../select";
export { Checkbox } from "../checkbox";
export { Switch as Toggle } from "../switch";
export { RadioGroup, RadioGroupItem as RadioItem } from "../radio-group";
export { Badge as _ShadcnBadge } from "../badge";
export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "../card";
export { Separator as Divider } from "../separator";
export { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "../tooltip";
export { Label } from "../label";
export { CandidateSelector, type CandidateSelectorProps, type CandidateItem } from "../../CandidateSelector";
export { DuplicateScanView, type DuplicateScanViewProps, type DuplicateScanProgress } from "../../DuplicateScanView";
export { DuplicateResultsView, type DuplicateResultsViewProps } from "../../DuplicateResultsView";
export { default as DuplicateConfigurationView, type DuplicateConfigurationViewProps } from "../../DuplicateConfigurationView";
