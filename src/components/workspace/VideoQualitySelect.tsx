import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { VIDEO_QUALITIES, type VideoQuality } from '@/lib/format'
import { useUiStore } from '@/store/uiStore'

/** Picture quality for songs downloaded from a link. The last choice is remembered. */
export function VideoQualitySelect() {
  const quality = useUiStore((s) => s.videoQuality)
  const setQuality = useUiStore((s) => s.setVideoQuality)
  const label = VIDEO_QUALITIES.find((q) => q.id === quality)?.label ?? quality

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">Video quality</span>
        <Select
          value={quality}
          onValueChange={(value) => {
            if (value) setQuality(value as VideoQuality)
          }}
        >
          <SelectTrigger aria-label="Video quality" className="w-32">
            <SelectValue>{label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {VIDEO_QUALITIES.map((q) => (
              <SelectItem key={q.id} value={q.id}>
                {q.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <span className="text-[11px] leading-relaxed text-muted-foreground">
        The sound is the best available at every quality. Lower ones download faster.
      </span>
    </div>
  )
}
