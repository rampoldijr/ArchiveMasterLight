// Design System — IconButton. Icon-only action with mandatory accessible name
// and optional tooltip. Presentation-only.
import { Tooltip, TooltipContent, TooltipTrigger } from "../tooltip";
import { Button, type ButtonProps } from "./Button";

export interface IconButtonProps extends Omit<ButtonProps, "aria-label"> {
  "aria-label": string;
  label?: string;
  tooltip?: string;
}

export function IconButton({ label, tooltip, size = "icon", variant = "ghost", className, ...props }: IconButtonProps) {
  const button = (
    <Button size={size} variant={variant} title={tooltip ?? label} className={className} {...props}>
      {props.children}
    </Button>
  );

  if (!tooltip) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
