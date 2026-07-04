-- 用户反馈表：全局反馈入口（一般反馈 / Bug 上报），仅管理员在后台查看处理。
-- 本地开发靠 create_all 自动建表；Supabase 生产环境需要手动执行本文件。

CREATE TABLE IF NOT EXISTS user_feedback (
    id text PRIMARY KEY,
    user_id text NOT NULL,
    type text NOT NULL,
    content text NOT NULL,
    screenshot_url text,
    context jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'open',
    admin_note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_user_feedback_user_id ON user_feedback (user_id);
CREATE INDEX IF NOT EXISTS ix_user_feedback_status ON user_feedback (status);
