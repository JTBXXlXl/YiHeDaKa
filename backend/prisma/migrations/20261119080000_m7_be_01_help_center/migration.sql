CREATE TABLE platform_user_roles (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role varchar(32) NOT NULL CHECK (role IN ('PLATFORM_SUPPORT','PLATFORM_MODERATOR','PLATFORM_SUPER')),
  granted_at timestamptz(3) NOT NULL DEFAULT now(),
  granted_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY(user_id,role)
);

CREATE TABLE help_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  name varchar(40) NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  status varchar(16) NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('PUBLISHED','HIDDEN')),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX help_categories_status_order_idx ON help_categories(status,display_order);

CREATE TABLE help_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  category_id uuid NOT NULL REFERENCES help_categories(id) ON DELETE RESTRICT,
  title varchar(80) NOT NULL,
  content text NOT NULL,
  keywords text[] NOT NULL DEFAULT '{}',
  display_order integer NOT NULL DEFAULT 0,
  status varchar(16) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  published_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now(),
  CONSTRAINT help_articles_title_not_blank CHECK (length(trim(title)) BETWEEN 1 AND 80),
  CONSTRAINT help_articles_content_not_blank CHECK (length(trim(content)) > 0)
);
CREATE INDEX help_articles_category_status_order_idx ON help_articles(category_id,status,display_order);

CREATE TABLE onboarding_guide_states (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  guide_version integer NOT NULL CHECK (guide_version > 0),
  guide_status varchar(16) NOT NULL CHECK (guide_status IN ('COMPLETED','DISMISSED')),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);

INSERT INTO help_categories (code,name,display_order,status) VALUES
  ('GETTING_STARTED','新手入门',10,'PUBLISHED'),
  ('CREATE_ACTIVITY','创建活动',20,'PUBLISHED'),
  ('CHECKIN_FILES','打卡和文件',30,'PUBLISHED'),
  ('REMINDER_MAKEUP','提醒和补卡',40,'PUBLISHED'),
  ('PRIVACY_ACCOUNT','隐私与账号',50,'PUBLISHED'),
  ('FAQ','常见问题',60,'PUBLISHED');

WITH seed(code,category_code,title,content,keywords,display_order) AS (VALUES
  ('A1','GETTING_STARTED','如何开始使用 EasyHe','使用微信登录后，可在首页查看今日进度。你可以先创建个人活动，也可以加入圈子后参与圈子活动。','{登录,首页,新手}',10),
  ('A2','GETTING_STARTED','个人活动与圈子活动有什么区别','个人活动由自己创建和管理。圈子活动由圈子成员参与，圈主和管理员有管理权限；部分活动需要邀请才能加入。','{个人活动,圈子,邀请}',20),
  ('A3','CREATE_ACTIVITY','如何创建打卡任务','创建时选择打卡任务并设置规则；草稿可继续编辑，发布后成员按规则参与。发布前请核对时间、参与范围与每日上限。','{创建,打卡任务,发布}',10),
  ('A4','CREATE_ACTIVITY','计划与独立任务','计划用于组织多个任务，也可以只创建独立任务。一次打卡只代表该任务的一次提交，不等于计划或全圈成员均已完成。','{计划,独立任务,完成}',20),
  ('A5','CREATE_ACTIVITY','全员可参与与仅邀请','开启全员可参与时，符合条件的圈成员可参与；关闭后须成为活动成员。参与权限与打卡互看、圈子加入审核分别设置。','{全员参与,邀请,成员}',30),
  ('A6','CHECKIN_FILES','如何提交一次打卡','填写标题和内容，按任务规则选择图片、文件、视频、位置或录音。附件上传完成后再提交；每日可提交次数以任务规则为准。','{提交,附件,录音,位置}',10),
  ('A7','CHECKIN_FILES','上传失败或附件未完成怎么办','上传未完成的附件不能用于提交。请检查网络后重试，确认附件状态与任务允许的类型、数量及大小；具体限制以页面和服务端提示为准。','{上传失败,附件,重试}',20),
  ('A8','CHECKIN_FILES','编辑、删除与恢复打卡','提交后 24 小时内可编辑并保留新版本。删除为软删除，符合条件时可在恢复窗口内恢复；管理侧作废另有规则。','{编辑,删除,恢复,版本}',30),
  ('A9','REMINDER_MAKEUP','提醒：个人提醒与任务未打卡提醒','个人提醒可设置提醒时刻，任务未打卡提醒还受任务与个人开关影响。微信订阅授权有可用次数，拒绝或次数用尽时无法继续发送；催办由发起人主动操作。','{提醒,订阅,催办}',10),
  ('A10','REMINDER_MAKEUP','如何申请补卡','在允许补卡的任务中提交申请，圈主同意后再按规则补交。补卡不使用二维码；扫码只用于签到场次。','{补卡,申请,扫码}',20),
  ('A11','PRIVACY_ACCOUNT','手机号、位置与隐私','普通打卡不强制绑定手机号。位置只在活动规则需要且你授权时使用；列表中的敏感信息会按权限和脱敏规则展示。','{手机号,位置,隐私}',10),
  ('A12','PRIVACY_ACCOUNT','谁能看到我的打卡与录音','打卡互看由活动规则控制，圈主和管理员可能因管理职责查看记录。录音的播放权限更严格，访问会留下审计记录。','{互看,录音,权限}',20),
  ('F1','FAQ','为什么提示请先加入圈子','只有当前有效的圈成员才能直接参与圈子任务；请先加入圈子并等待所需审核。','{加入圈子,成员}',10),
  ('F2','FAQ','为什么提示须先成为活动成员','该任务未开放给全部圈成员；请通过活动邀请或加入流程成为活动成员。','{活动成员,邀请}',20),
  ('F3','FAQ','订阅消息开了为何没收到','可能是授权次数用尽、拒绝授权、静默时段、当日已完成，或已经退出圈子、任务已结束。','{订阅,提醒,收不到}',30),
  ('F4','FAQ','补卡能否扫码完成','不能。扫码仅用于签到场次，补卡须走任务的申请与补交流程。','{补卡,扫码}',40),
  ('F5','FAQ','退出圈子后记录还在吗','历史记录按既有规则保留，当前可见范围会随圈子成员身份变化。','{退出圈子,历史}',50)
)
INSERT INTO help_articles(code,category_id,title,content,keywords,display_order,status,published_at)
SELECT seed.code,c.id,seed.title,seed.content,seed.keywords::text[],seed.display_order,'PUBLISHED',now()
FROM seed JOIN help_categories c ON c.code=seed.category_code;
