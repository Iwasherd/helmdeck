<!-- Draft a new review comment anchored to a diff line. ⌘↵ submits, Esc cancels. -->
<script>
  let { line, onSubmit = () => {}, onCancel = () => {} } = $props();
  let txt = $state('');
  let ta;
  $effect(() => { ta?.focus(); });
  function submit() { const v = txt.trim(); if (v) onSubmit(v); }
</script>

<div class="rv-thread selected">
  <div class="rv-thread-h"><span class="i i-lucide-message-square"></span><span>New thread · line {line}</span><span class="grow"></span></div>
  <div style="padding:10px 12px 0">
    <textarea bind:this={ta} class="rv-newta" rows="3" placeholder="Comment on this line…" bind:value={txt}
      onkeydown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); submit(); }
        else if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
      }}></textarea>
  </div>
  <div class="rv-foot">
    <button class="btn btn-primary" style="height:28px;font-size:12.5px" disabled={!txt.trim()} onclick={submit}>
      <span class="i-lucide-message-square"></span>Comment
    </button>
    <button class="btn" style="height:28px;font-size:12.5px" onclick={onCancel}>Cancel</button>
    <span class="grow"></span>
    <span class="kbd">⌘↵</span>
  </div>
</div>
