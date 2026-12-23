<!-- 侧边栏头部：品牌与退出。 -->
<script lang="ts">
  import { signOut } from '../../session.svelte';
  import { ccNode } from '../automation';
</script>

<strong>ChatCraft</strong>
<button
  class="ghost"
  onclick={signOut}
  {@attach ccNode({
    id: 'app.sign-out',
    role: 'button',
    label: '退出登录',
    actions: ['press'],
    mutating: true,
    invoke: () => signOut()
  })}
>
  退出
</button>
