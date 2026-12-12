$ErrorActionPreference = 'Stop'
$source = 'D:/project/EasyHe/wechat-miniprogram/docs/易合打卡上线评审使用说明书-横向图文版.pptx'
$target = 'D:/project/EasyHe/wechat-miniprogram/docs/易合打卡上线评审使用说明书-核心业务补充版.pptx'
$app = New-Object -ComObject PowerPoint.Application
$deck = $app.Presentations.Open($source, $false, $false, $false)
try {
  $items = @(
    @{title='圈子成员'; desc='圈子详情进入成员目录，查看成员总数、头像、昵称和角色。圈主或管理员可处理入圈申请，并按权限管理成员。'; flow='圈子详情 → 成员 → 查看成员；管理者可打开入圈申请和成员打卡。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/members.png'},
    @{title='打卡评论'; desc='打开一条打卡记录，在互动区切换到「评论」。可发表顶级评论并回复他人；页面展示评论数量和内容。'; flow='活动动态或历史 → 打卡详情 → 评论 → 输入内容 → 发表评论。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/comments.png'},
    @{title='圈主点评'; desc='打卡详情的「点评」与普通评论分开。仅圈主或管理员可发表点评，成员可查看已发布的点评。'; flow='成员打卡 → 打卡详情 → 点评 → 输入内容 → 发表点评。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/reviews.png'},
    @{title='创建计划'; desc='在圈子内填写计划名称，可选填目标说明和结束日期；开始日期为必填。提交后先生成草稿计划。'; flow='圈子详情 → 计划 → 创建计划 → 填写名称与日期 → 创建草稿计划。计划发布不会自动发布下属任务。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/plan-create-live.png'},
    @{title='创建计划任务'; desc='进入计划详情，选择「在本计划下创建任务」。新任务归属该计划；设置任务名称、打卡规则、时间和参与范围后保存或发布。'; flow='计划详情 → 在本计划下创建任务 → 填写规则 → 保存草稿或发布。单次打卡成功不代表计划已完成。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/plan-task-create.png'},
    @{title='创建独立任务'; desc='圈子可直接创建不归属计划的独立任务。独立任务在专门列表展示，不计入计划完成；以后可由管理者添加到计划。'; flow='圈子详情 → 独立任务 → 创建任务 → 填写规则 → 保存或发布。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/standalone-task-create.png'},
    @{title='任务打卡'; desc='从任务详情进入打卡页，按任务规则填写内容并添加允许的附件；上传完成后提交。可保存草稿，提交后在动态或历史中查看。'; flow='任务详情 → 去打卡 → 填写内容或附件 → 等待上传完成 → 提交 → 查看打卡详情。'; image='D:/project/EasyHe/wechat-miniprogram/docs/user-manual-images/review-core/checkin-submit-live.png'}
  )
  foreach ($item in $items) {
    $slide = $deck.Slides.Item(7).Duplicate().Item(1)
    $slide.MoveTo($deck.Slides.Count)
    $slide.Shapes.Item(2).TextFrame.TextRange.Text = $item.title
    $slide.Shapes.Item(4).TextFrame.TextRange.Text = $item.desc
    $slide.Shapes.Item(6).TextFrame.TextRange.Text = $item.flow
    $picture = $slide.Shapes.Item(1)
    if ($item.image) {
      $left=$picture.Left; $top=$picture.Top; $width=$picture.Width; $height=$picture.Height
      $picture.Delete()
      $slide.Shapes.AddPicture($item.image, 0, -1, $left, $top, $width, $height) | Out-Null
    } else {
      $picture.Delete()
      $slide.Shapes.Item(1).Left = 78
      $slide.Shapes.Item(1).Width = 810
      $slide.Shapes.Item(2).Left = 80
      $slide.Shapes.Item(2).Width = 790
      $slide.Shapes.Item(3).Left = 80
      $slide.Shapes.Item(3).Width = 790
      $slide.Shapes.Item(4).Left = 80
      $slide.Shapes.Item(4).Width = 790
      $slide.Shapes.Item(5).Left = 80
      $slide.Shapes.Item(5).Width = 790
      $caption=$slide.Shapes.AddTextbox(1,80,475,790,28)
      $caption.TextFrame.TextRange.Text=$item.note
      $caption.TextFrame.TextRange.Font.Size=11
      $caption.TextFrame.TextRange.Font.Color.RGB=9276813
    }
  }
  $deck.Slides.Item(17).MoveTo(10)
  $deck.SaveAs($target,24)
  Write-Output $target
  Write-Output "slides=$($deck.Slides.Count)"
} finally { $deck.Close(); $app.Quit() }
