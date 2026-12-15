# API v1（0.5.0 备份文件夹）

## 精确查重（Web）

- `GET duplicates?folder_id=&type=image&before=@page:0`：按SHA256＋大小聚合独立资产，每页12组，返回items（sha256、size、copies、earliest）、page_index及next。folder_id留空查所有可见资产，指定目录则递归；type为image/video/file/all，默认image。回收站和非READY资产排除，权限过滤在分组之前完成。
- `GET duplicates/members?sha256=...&size=...&folder_id=&type=image&before=@page:0`：同一范围内的组成员每页48份，按created、id升序，返回recommended_id、成员的can_rename和references。references包含最多16个完整目录、是否有图集关联、是否截断及不透明stamp；不返回隐藏图集名称或成员ID。
- `POST duplicates/trash`：`{folder_id,type,keep_id,keep_stamp,remove:[{id,stamp}],confirm_references:true}`。仅可写账号，每次1–20份，禁止包含保留项或重复ID。重新检查范围、权限、关联与完整原件SHA256；全部通过才在单事务内移入回收站。失败整批不写；409表示资料或关联变化/原件异常。返回count、keep_id及space_released:false，不自动转移引用或永久删除。
- `POST uploads`的响应新增already_present（当前目标已有相同内容，跳过传输）及other_copy_count（当前可见其他目录的活动副本数，仅新建任务返回）；回收站文件不会被标记为成功去重。

查重结果是实时分页而非冻结快照。超16个目录或图集关联的资产不可通过本接口清理。哈希复核时按asset ID排序加锁，事务内再次检查保留项及所有副本状态，防止并发互相清理导致两份均被删除。现有客户端可忽略上传响应的新字段。

同源网页使用 HttpOnly 会话 Cookie；原生客户端可使用 `Authorization: Bearer <会话令牌>`。统一采用用户名与密码登录，普通网页登录不在JSON中返回令牌；原生客户端在登录JSON中设置 `client:"native"` 才取得令牌。当前为共享家庭资料库，文件不按用户隔离，上传任务按账号归属。

角色：`admin` 管理账号及全部任务；`member` 浏览、下载及上传/管理自己的任务；`viewer` 仅浏览下载。所有写接口均在服务端检查权限。

| 请求 | 作用 |
| --- | --- |
| GET /api/v1/server | 公共服务名称、身份、版本与连接模式 |
| POST /api/v1/login | `{username,password,client?}` 账号登录 |
| GET /api/v1/me | 当前user_id、username、display_name、role、admin、can_upload |
| POST /api/v1/logout | 清除当前会话 |
| GET /api/v1/overview | 文件统计、容量、容量预留与连接信息 |
| GET /api/v1/users | 管理员列账号，不返回密码摘要 |
| POST /api/v1/users | 管理员 `{username,display_name,role,password}` 创建账号 |
| POST /api/v1/users/{id} | 管理员更新display_name、role、enabled、new_password（均可选） |
| POST /api/v1/password | 本人 `{old_password,new_password}`；该账号旧会话全部失效 |
| POST /api/v1/uploads | 幂等创建上传任务 |
| GET /api/v1/uploads/{id} | 任务状态与服务器确认偏移 |
| PUT /api/v1/uploads/{id}/data | 顺序二进制块上传 |
| POST /api/v1/uploads/{id}/complete | 完整校验排队，返回202；重复调用返回同一结果 |
| POST /api/v1/uploads/{id}/cancel | 取消尚未入库的UPLOADING任务，丢弃临时进度并释放容量预留；重复调用幂等 |
| GET /api/v1/tasks/page | `{items,next}`，每页50条，before游标，filter=all/active/failed/ready；保持账号任务隔离 |
| GET /api/v1/tasks | 最近100条任务；用户只看自己的任务，管理员看全部 |
| POST /api/v1/sources/status | `{task_ids:[上传任务id]}`，1至100个不重复48位小写十六进制ID；只核对当前账号自己的任务 |
| GET /api/v1/assets | `{items,next}`，limit默认60，范围1至100，Web使用48 |
| GET /api/v1/assets/{id}/original | 原件/单段Range，`?download=1`强制下载 |
| GET /api/v1/assets/{id}/metadata | 登录后读取文件信息及有限的图片尺寸/EXIF；解码不可用时 image.available=false，字段缺失不推断 |
| GET /api/v1/assets/{id}/thumbnail | JPEG缩略图；不可用时404 |
| POST /api/v1/assets/{id}/rename | `{name,old_name}`；更改共享资料库名称，保留扩展名 |
| GET /api/v1/certificate | 管理员下载公开服务器证书 |
| GET /api/v1/folders | 共享文件夹列表，48项分页，before游标；默认文件夹在第一页首项 |
| POST /api/v1/folders | `{name,description?}` 创建本人文件夹 |
| GET /api/v1/folders/{id} | 文件夹信息及can_write/can_edit/is_default |
| GET /api/v1/folders/{id}/items | 48项分页，before/type/q；普通文件同样支持 |
| POST /api/v1/folders/{id}/edit | `{name,description?}` 修改名称/说明 |
| POST /api/v1/folders/{id}/delete | 文件归入默认目录，原件保留 |
| POST /api/v1/folders/{id}/add | `{asset_ids:[...]}` 添加引用，不复制内容 |
| POST /api/v1/folders/{id}/remove | `{asset_ids:[...]}` 从此目录归入默认目录 |
| POST /api/v1/folders/{id}/move | `{asset_ids:[...],target_id}` 移动目录引用 |

JSON POST 需要 `Content-Type: application/json`，不带数据时发送 `{}`。状态改变操作拒绝非同源 Origin。未提供跨域网页 CORS 或通用原生桥。

用户名3至32位ASCII字母/数字/下划线/点/短横线，显示名称支持中文，密码至少6个字符。用户名创建后不修改；至少保留一个启用管理员。禁用、改角色和重置密码会撤销该账号全部会话。浏览器管理员会话有效期1天，其余账号7天。旧版 `/pairing`、`/pair`、`/devices` 接口已移除。

创建上传的例子：

```json
{
  "client_task_id": "客户端持久任务标识",
  "name": "我的照片.jpg",
  "size": "123456",
  "sha256": "64位小写十六进制摘要",
  "source_key": "客户端媒体来源标识",
  "album": "Camera",
  "modified": "1793750400000"
}
```

`size/offset/created/modified` 等64位字段以十进制字符串传输。上传块设置 `Content-Length`、`X-Upload-Offset`、`X-Chunk-SHA256`，Body为原始字节。浏览器自行生成 Content-Length，不要在JS中手工覆盖。

409表示需重新查询确认偏移或状态；429表示稍后重试；422表示校验失败；507表示容量或写盘问题。错误结构为 `{code,message}`。`UPLOADING → VERIFYING → COMMITTING → READY`；异常为ERROR，错误任务不等于备份成功。

暂停前台传输可以直接终止请求，确认块不会被撤销。取消任务会丢弃未入库的临时进度并释放容量预留；不能取消正在校验/入库或已经READY的文件。此预览版尚未实现会话自动过期，长期未完成项可在任务页手动取消。

`GET assets` 可使用 `type=image|video|file`、`q=文件名` 、`limit=1..100` 和上次返回的 `before=next` 游标。原件路径不对客户端开放。


0.3 新增 `assets?order=timeline|created`，缺省为 created 以保持旧客户端兼容。timeline 按 modified>0 时的文件修改时间，否则 created 倒序；同时间按 id 倒序，返回 order 和各项 timeline_time（十进制毫秒字符串）。游标必须配合相同排序、筛选和搜索使用，切换条件需丢弃旧游标。

`sources/status` 返回 `{items:[{id,state,size,modified,sha256,asset_id}]}`。仅返回当前账号上传任务，即使管理员也不返回别人的匹配项；不存在或不属于自己的 ID 被省略。READY 任务对应原件缺失/大小不符时返回 MISSING，不暴露路径或手机 URI。此接口核对现有本机历史任务，不按任意文件名推断已备份，也不取代最终完整 SHA256 校验。

0.3.1 视频封面与图片复用 thumbnail API，preview=READY 后返回 JPEG。封面失败不改变原件 READY；新增 MKV/AVI/3GP/MPEG/TS 类型，并修复旧视频的 octet-stream MIME。metadata 返回 size/created/modified 的十进制字符串，图片像素与方向为数值，EXIF 常见字段位于 image.exif，不含磁盘路径。

0.4.1：资料库列表和图集内容列表的文件新增布尔字段 `can_rename`，由当前账号权限决定。管理员可重命名所有 READY 文件；普通用户需要存在自己所属的 READY 上传任务指向该文件（内容去重后的多个上传者均可管理）；只读用户不可修改。图集管理权限不等于文件改名权限。

`POST assets/{id}/rename` 接收完整新名称 `name`（UTF-8 最多240字节）和打开编辑时的完整原名称 `old_name`。原名称不符返回409/NAME_CHANGED，避免覆盖其他人的修改；修改扩展名返回400/EXTENSION_CHANGED；无归属权限返回403/ASSET_OWNER_REQUIRED，只读返回403/READ_ONLY。禁止路径字符、控制字符、首尾空格、末尾句点及Windows保留名称。成功返回更新后的文件对象及 `can_rename`，不包含磁盘路径。

仅修改 `assets.name`：下载名称、按名称搜索和所有图集使用新名称；文件ID、内容路径、字节、摘要、MIME、大小与时间线时间不变。上传任务与手机来源名称保留，重选原文件仍按摘要去重，不会恢复旧名称。允许不同文件拥有相同的显示名称。

0.5：公共server信息新增 `backup_folders:true`。文件夹是逻辑关联，ID为 `default` 或48位小写十六进制。所有账号可浏览；管理员管理全部，member可写默认目录及自己创建的目录，viewer只读。默认目录不可改名或删除；其他目录名称按创建者去重。文件夹add/remove/move每次1至100个不重复文件ID，整批事务执行；从共享默认目录移出时，普通用户还必须有对应文件的已确认上传记录。文件夹管理权限不授予全局文件重命名权限。

上传创建可选 `folder_id`，省略使用 default。同一 client_task_id 不允许更换请求目标。复用 READY 任务前会检查当前目录关联、权限及原件 SHA256。文件已移走时可使用同一请求重新上传，旧任务 ID 仍可用于查询历史。目录内优先复用活动原件，只有回收站副本时返回 trashed=true。不同目录分别处理。

删除含 UPLOADING、VERIFYING 或 COMMITTING 任务的目录返回 409 FOLDER_UPLOAD_PENDING。任务及历史列表的 folder_id 和 effective_folder_id 保留任务目标，folder_defaulted=false，不自动回退共享目录。

旧版遗留的 VERIFYING 或 COMMITTING 任务若目标目录已删除，重启后转为 ERROR / FOLDER_UNAVAILABLE。仅原上传账号可调用 `POST /api/v1/uploads/{id}/recover-destination`，传入 `{"folder_id":"可写目标ID"}`。返回 202 表示已排队重新核验，必须继续查询至 READY。目标中已有相同内容时返回 409。

`sources/status` 可附带 `folder_id`，每项增加 `in_folder`，同时核对原件存在和目录关联。不能仅凭全局READY跳过向另一个目录添加关联。默认未指定folder_id时保持旧响应兼容。旧客户端省略目录仍使用默认目录。升级会将现有READY原件补关联到默认目录，不移动内容文件；运行旧服务程序写入升级后的库会遗漏目录关联，不支持回退运行。
# v1.0新增：回收站与移动来源

- `POST /api/v1/assets/trash`、`POST /api/v1/assets/restore`：JSON为 `{"asset_ids":["48位asset id"]}`，每批1至100项，整批事务；返回count/restored。管理员管理全部，member仅操作自己有上传记录的原件，恢复另要求本人删除；viewer拒绝。
- `GET /api/v1/trash?before=&type=all&q=`：每页48项，返回items/next；按删除时间和id倒序，游标`deleted_at:id`。member仅列本人删除，管理员全部；不返回物理路径。
- `GET /api/v1/assets/{id}/folders`：返回此活动原件当前所属的可浏览文件夹及can_write。移动使用已有 `POST /api/v1/folders/{source_id}/move`，提交asset_ids和target_id；指定来源之外的关联保持。
- `POST /api/v1/sources/status`：回收站中的任务返回 `state:"TRASHED"`，区别于MISSING。原件保留、同目录去重继续有效，客户端不应自动恢复或重新入队。
- `GET /api/v1/overview`新增trash.files/trash.bytes，表示保留的回收站记录和大小。library仅统计活动原件；磁盘available仍来自实际文件系统。

回收站记录保留原件及分类，普通列表、封面、原件/元数据读取隐藏。无永久清空/自动到期；恢复仍检查原件存在及大小。错误批次回滚，状态已改变返回409。现有所有认证、请求体限制和角色约束继续生效。

## 1.1.1 移动前核对共同来源

`POST /api/v1/folders/move-options`，正文 `{"asset_ids":["48位小写十六进制ID", "..."]}`，1 至 1000 个不重复 ID。本接口正文限 64 KiB；其他普通 JSON 接口仍维持 16 KiB。需要登录且拥有上传权限。

成功返回 `{items:[folder对象...],selected_count:数量}`，只列出同时含有全部所选活动原件、且当前账号可以移出的来源文件夹。共享默认目录还要求普通用户有全部所选原件的上传归属；不因为有权浏览就获得移动权限。文件被删除或转入回收站时返回 409/SELECTION_CHANGED；重复/无效/超限为400，只读为403。返回空 items 代表没有共同的可管理来源；可以使用“加入文件夹”，或按来源分别移动。

此接口不写分类或移动原件，不返回磁盘路径。来源只有一个时客户端可直接选择目标；多个来源时让用户选择。实际写入仍走已有 folders/{id}/move，每批最多100项，各批事务独立。预检不是锁定整个操作，其他用户仍可能改变成员关系；中途失败须报告已确认数量并保留其余项，不能显示全部成功。


## 1.3.0补充

- `GET /assets?order=timeline&from=毫秒&to=毫秒`：timeline_version=2，按taken→modified→created排序，范围为[from,to)。返回taken、taken_text、taken_zone、timeline_time、time_source；时间/大小仍是十进制字符串，游标与排序表达式一致。
- `GET /assets/calendar?type=all&q=&offset=480`：登录后按调用方当前UTC分钟偏移汇总年月（最多2000组），返回items[{month,count}]及remaining旧图片索引数；offset限-840～840。
- `GET /folders` / `GET /folders/{id}`：增加photo_count、video_count、total_bytes。为活动目录内容引用统计，不代表物理去重后新增占用。
- `GET /connection`：登录后读取可连接地址，不包含认证凭据；`GET /connection/qr?endpoint=...`只允许本服务列出的地址，返回本地生成的SVG。
- `POST /admin/backups {}`：仅管理员，201返回metadata快照清单（contains_originals=false）。`GET /admin/backups`列最近100份；`GET /admin/backups/{id}/download`为管理员流式ZIP64下载，含catalog.db、config/server.json、backup.json，不含原件。会话凭据不保存在快照里。
- 停服维护：`--migrate-to 空目录`、`--verify-library 迁移目录`、`--restore-backup 解压目录 --migrate-to 空目录`。均不覆盖源资料。完整迁移包含上传临时文件和确认偏移；元数据恢复不能保证这些文件，未完成任务改为ERROR / RESTORED_METADATA_RESELECT，客户端应明确重试。

完整使用与限制见[1.3.0说明](20261113-时间线备份迁移与手机连接.md)。

## 1.4.0 多级目录与成员权限

本节替代旧版本的“全部共享”“删除后默认回退”“跨目录全局去重”约定。公共`GET /server`新增`folder_acl_version:1`、`folder_max_depth:16`，member_mode为`folder_acl_accounts`。目录ID、资产ID和大小字符串约定不变。

### 结构与查询

- `GET /folders`未传parent_id时返回可见目录扁平分页列表；`parent_id=`显式空值只取一级，`parent_id=ID`只取直接子目录。每页48项，沿用before/next，先过滤权限再分页。
- 目录对象新增parent_id、policy、full_path、breadcrumbs（从一级到自身的id/name）、depth、access_level（1/2/3）、can_manage、child_count和stats_scope:`direct`。can_write代表权限至少2，can_edit代表可修改目录。文件统计只算本层可见活动资料。
- `GET /folders/{id}/items`另返回children（直接子目录首个分页对象）；更多子目录走`GET /folders?parent_id=ID&before=...`。
- `POST /folders {"name":"2026年","parent_id":"父目录ID"}`创建子目录，需父目录管理权；parent_id省略或空值创建一级。新一级private，子级inherit。
- `POST /folders/{id}/relocate {"parent_id":"目标父目录ID或空字符串","confirm_access_change":true}`移动整棵目录。源和目标父目录均需管理权；空值移到一级，原inherit策略变private。保留ID及磁盘原件位置，检查循环、同名和16层上限。
- edit/delete需管理权。delete只接受无子目录、无任何文件关联的目录（含回收站引用），否则409/FOLDER_NOT_EMPTY。默认文件夹不可改名、删除或更改权限。

### 权限

`GET /folders/people`为有上传能力账号返回启用账号id/username/display_name/role，不含凭据。`GET /folders/{id}/permissions`需管理权，返回目录及people、grants。

`POST /folders/{id}/permissions`需管理权，JSON上限64KiB，例如：

```json
{"policy":"restricted","grants":[{"user_id":"48位账号ID","level":2}],"confirm_access_change":true}
```

policy为private/restricted/public/inherit，一级不接受inherit。restricted每目录最多200个不重复账号，level为1只读、2可整理、3管理；其他策略不保存grants。legacy仅用于旧目录迁移，不能新设。

有效权限取所有祖先限制的最小值，viewer再限制为只读；服务器管理员全权，目录所有者也受祖先限制。显式子级授权超过接收者父级权限返回400/PARENT_PERMISSION_LIMIT；管理者保存后失去管理权返回409/SELF_ACCESS_REQUIRED；整次事务回滚。缺少confirm_access_change为409/ACCESS_CONFIRM_REQUIRED。

### 文件引用与上传

旧多目录关联保留，文件读写权限取所属目录交集；图集不扩权。`folders/{id}/add|remove|move`增加`confirm_access_change:true`，每批100项、整批事务，需目录写权限和文件整理权限；旧默认目录保留上传归属限制。

媒体列表、时间线、日历、统计、图集、回收站、下载/Range、缩略图、元数据和ZIP均检查可见性。不可见媒体按404处理；已知但删除/无权的目录查询为403，未知目录仍可404。目录错误不能作为自动改存默认目录的信号。

任务保留原folder_id，effective_folder_id不改成default，folder_defaulted为false；folder_unavailable标记目标删除。无访问权的历史任务folder_name用通用提示，避免暴露后续目录名称。来源状态增加INACCESSIBLE并隐藏asset_id。

创建、写块、完成和后台提交复核目标权限。传块期间撤权则当前块回滚，确认offset不前移；VERIFYING/COMMITTING保留字节与中间状态，恢复权限后查询或complete可重启核验。上传者可取消自己仍为UPLOADING的失效目标任务。均不回退共享目录。

去重只复用同一目标目录中本人可读取的READY记录；跨目标相同内容建立独立记录及物理原件。在线快照与完整迁移含folder_acl和folder_tree，不支持用旧程序重开升级后的库。

使用与验证边界见[多级目录说明](20261114-多级目录与权限继承.md)。


## 1.5.0 补充

- `GET assets`、`GET folders/{id}/items`、`GET albums/{id}/items` 支持 `sort=name_asc|name_desc|modified_desc|size_desc|size_asc`；省略保持原顺序。自定义排序使用 `before=@page:N` 或 `@last`，返回 `page_index` 与下一页游标。搜索 `q` 按字面子串匹配，`_`、`%` 无通配含义。
- `POST uploads` 可传 `legacy_client_task_id`，仅复用当前用户、相同摘要/大小/目标且非 ERROR/CANCELLED 的旧任务。任务查询/创建响应增加 `trashed` 布尔字段；READY 且 trashed=true 不表示文件已恢复到活动资料库。
- `POST albums/{id}/cover` 传 `asset_id:""` 恢复自动封面；仍校验图集管理权限。
- `POST folders/{id}/relocation-impact` 传 `parent_id`（根为 `""`），返回子树目录数、最多200账号的 before/after readable/writable/manageable 目录数及 truncated。仅源/目标管理者可调用；预览不持久修改目录，执行仍需 confirm_access_change。
- `GET overview` 的 trash 代表可管理回收站范围；retained_trash 为有目录访问权的保留原件，用于占用统计。

以下维护接口均只允许管理员：

| 接口 | 输入/输出 |
| --- | --- |
| `GET admin/library-maintenance` | health 当前轮状态、counts、schedule |
| `POST admin/health/start` | 可选 rate_mib 1–256，默认32；固定本轮 READY/MISSING 清单 |
| `POST admin/health/pause`、`resume`、`cancel` | 空JSON；无匹配状态返回409 |
| `GET admin/health/results?before=...` | 异常结果每页100项，next 为 asset_id；仅最新一轮 |
| `POST admin/backup-schedule` | enabled 布尔、interval_hours 1–720、keep 1–100（默认7） |
| `GET admin/history?before=...` | 最新操作每页50条，next 为序号；最多保留10000条 |

健康检查状态：IDLE/RUNNING/PAUSED/INTERRUPTED/CANCELLED/COMPLETED。检查只报告，不改原件；重启的 RUNNING 转 INTERRUPTED，需显式 resume。定时快照默认关闭；保留策略只处理 automatic=true 的数据库快照，不处理手动快照和原件。

## 1.6.0 相似照片

所有接口均要求登录。路径相对 `/api/v1/`。原件和缩略图沿用现有鉴权接口。

- `GET similar/status` 返回可见全库的 total、pending、skipped、cancelled 及扫描状态 state。数字计数为十进制字符串。
- `POST similar/scan` 仅限管理员。action 支持 pause、resume、cancel、retry。cancel 取消待分析项，保留结果和新入库扫描，resume 恢复取消项。
- `POST similar/search` 接受 mode（strict、standard、loose）、page（从 0 开始）、source（按照片 ID 查找）、ignored（仅当前账号的忽略记录）、folder_ids（至多 16 个目录 ID，以逗号分隔）、from 和 to（毫秒，下界含、上界不含）。可用 recent 指定至多 200 个新上传 ID，summary 只查统计。返回 groups、page、last 和 items，每页最多 4 组，每组最多 8 张，超出时重复展示基准。members 首项为基准，recommended_id 仅作提示。等级不代表概率。普通分组对相同摘要仅取一个代表，成员直接与基准比对。
- `POST similar/ignore` 接受 first、second、mode 和 undo。忽略以账号和两个原件 ID 记录，删除原件后随之移除。
- `POST similar/trash` 沿用 duplicates/trash 的 keep_id、keep_stamp、remove 和 confirm_references，必须再提供 type=image、confirm_different=true 和查找时的 mode、目录与时间范围。保留项与每张待清理照片必须直接相似。每张照片按自身的摘要复核，整批通过后移入回收站。
- 精确查重也支持 folder_ids，与单目录 folder_id 互斥。所有目录范围都包含子目录。
