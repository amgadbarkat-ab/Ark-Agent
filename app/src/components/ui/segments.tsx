import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

/**
 * One of a few, all in sight: the theme, the language. A radio group to the keyboard and to a screen
 * reader (arrow keys move, one is always chosen), drawn as one control with the choice filled in.
 */
export function Segments<T extends string>({
  labelledBy,
  onChange,
  options,
  value,
}: {
  /** The id of the row's title. */
  labelledBy: string;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; lang?: string }>;
  value: T;
}) {
  return (
    <RadioGroup
      aria-labelledby={labelledBy}
      className="flex min-h-[38px] flex-wrap items-center gap-px rounded-[11px] border border-input bg-background p-[2px]"
      onValueChange={(next) => onChange(next as T)}
      value={value}
    >
      {options.map((option) => (
        <Radio.Root
          className="inline-flex h-8 min-w-[60px] cursor-pointer items-center justify-center rounded-[9px] px-3 text-[13px] font-[610] text-muted-foreground outline-none transition-colors duration-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-checked:bg-accent data-checked:text-accent-foreground"
          key={option.value}
          lang={option.lang}
          value={option.value}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
