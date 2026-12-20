<!-- Review comment avatar: "you" (the local user) vs a reviewer (colored by hue). -->
<script>
  let { c, size = 22 } = $props();
</script>

{#if c.who === 'you'}
  <span class="avatar you rv-av" style="width:{size}px;height:{size}px;">{c.init || 'W'}</span>
{:else}
  <span class="avatar rev rv-av"
        style="width:{size}px;height:{size}px;background:oklch(0.36 0.05 {c.hue || 250} / .55);color:oklch(0.82 0.09 {c.hue || 250});">{c.init}</span>
{/if}
