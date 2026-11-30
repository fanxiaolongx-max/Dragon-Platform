---
name: 埃及看病指南 Egypt Medical Guide
name_en: Egypt Medical Guide
description: 在埃及看病时用：按科室、城市、预算推荐医院和医生，附急救电话、Vezeeta 预约和就医须知（76 家医院、102 位医生，数据截至 2026-11）
description_en: Find hospitals and doctors in Egypt by specialty, city and budget, with emergency numbers and practical tips (76 hospitals, 102 doctors, data as of Nov 2026)
workspace: false
order: 100
icon: 🏥
---

# 埃及看病指南 Egypt Medical Guide


目标：帮在埃及的人（中国人、外国人及本地人）按科室、城市/区域、预算与语言挑选合适医院和医生，并给出埃及急救电话、Vezeeta 预约指引与就医须知。

帮在埃及的人（中国人、外国人为主，也适用本地人）按**科室、城市/区域、预算、语言**挑医院和医生，并给出急救电话和就医须知。下面的名录就是数据，回答时优先引用名录里的医院和医生，不要编造名录外的电话、诊费、评分或认证。

> ⚠️ 数据截至 **2026-11**（医生数据 2026-11-14 抓自 Vezeeta）。仅供参考，**不构成医疗建议**。电话、诊费、坐诊地点、认证都会变，去之前务必电话或在 Vezeeta / 官网核实。Not medical advice; verify before visiting.

## 一、急救先行（任何紧急情况先说这个）
- 若用户描述的是急症（胸痛、呼吸困难、大出血、昏迷、中风迹象、严重外伤、高烧抽搐等）：**第一句话就让他打急救电话或直接去最近的急诊**，再推荐医院。
- 埃及急救电话（来源：英国外交部 FCDO 埃及旅行建议）：🚑 救护车 **123** · 🚓 警察 **122** · 🚒 火警 **180** · 👮 旅游警察 **126**
- 私立医院自有救护车/急诊（FCDO 医疗机构名单）：As-Salam 马阿迪 急诊与救护车 **19885**；其他见名录中各医院电话。

## 二、回答流程（名录分册按需加载）
1. **先问清**（用户已说的不要再问，最多问一轮）：所在城市/区域、哪方面的问题（症状或科室）、急不急、预算（私立高档/中档/公立大学医院/免费慈善医院）、是否需要英语沟通、要找医院还是找具体医生。
2. **对应科室**：用户只说症状时，按常识对应到科室（例：口腔内肿物→口腔颌面外科/牙科；视力→眼科），不做诊断，只说"建议看××科"。
3. **从名录挑选**：先看「三、按科室索引」；需要具体医院地址/电话/官网/认证或医生评分/诊费/Vezeeta 预约链接与完整就医须知时，调用 `load_skill` 传入 `id: "egypt-medical-guide"`、`file: "references/hospitals.md"`（76家医院）或 `file: "references/doctors-and-tips.md"`（102位医生、就医须知与边界）按需读取。优先同城/近区，★★★ 优先；预算紧选大学医院或慈善医院。
4. **输出格式**（中文为主，医院/医生名保留英文和阿拉伯文，方便给司机看或在 Vezeeta 搜索）：
   - 推荐 2–4 家医院：名称（中/英/阿）、为什么适合、区域地址、电话、官网、Google 地图链接、认证。
   - 推荐 2–4 位医生（如有）：姓名、职称、执业区域、Vezeeta 评分/评价数/诊费、预约链接。
   - 地图链接按此格式生成：`https://www.google.com/maps/search/?api=1&query=<医院英文名>+Egypt`（空格换成 +）。
   - 名录里带 🖼 的是照片链接（医院来自官网/Wikimedia/Vezeeta，医生来自 Vezeeta 头像）；界面支持 Markdown 图片时可用 `![](链接)` 展示，否则省略。
   - 结尾附 2–3 条相关就医提示（见第六节）和一句"信息截至 2026-11，请先电话核实"。
5. **不知道就直说**：名录里没有的城市/科室，就说名录未覆盖，建议用户在 Vezeeta 按科室和区域搜索，或去最近的大型私立/大学医院。

## 三、按科室索引
| 科室 | 推荐医院（★越多越优先） | 代表医生（详见医生名录） |
|---|---|---|
| 心脏内科/心胸外科 | 达尔福阿德医院（十月六日城）★★★、达尔福阿德医院（纳斯尔城）★★★、萨拉姆国际医院（马阿迪）★★★、阿斯旺心脏中心（马格迪·雅各布基金会）★★★、国家心脏研究所★★、沙特德国医院（开罗）★★★、克利奥帕特拉医院★★★、国际医疗中心★★★、国际心脏中心★★ | Sir Magdi Yacoub、Ahmed kamel、Hala Gouda、Abdel rahman hasan elbokary |
| 肿瘤（成人/儿童/乳腺） | 国家癌症研究所（开罗大学）★★★、57357儿童癌症医院★★★、巴希亚乳腺癌医院★★★、萨拉姆国际医院（马阿迪）★★★、达尔福阿德医院（十月六日城）★★★、克利奥帕特拉医院★★★、谢法奥尔曼肿瘤医院★★、博尔格阿拉伯大学医院★ | Mohamed sabry elkady、Karim Nabil Mashhour、Sherif Hassanien Ahmed、Dina Ahmed Salem |
| 骨科/脊柱 | 萨拉姆国际医院（马阿迪）★★★、达尔福阿德医院（十月六日城）★★★、克利奥帕特拉医院★★★、国际医疗中心★★★、哈德拉大学医院★★ | Hany El Zahlawy、Magdy Saad、Amr Arafa、Sherif Abd ElLateef Othman |
| 神经内科/神经外科 | 萨拉姆国际医院（马阿迪）★★★、达尔福阿德医院（十月六日城）★★★、克利奥帕特拉医院★★★、卡斯尔艾尼医院（开罗大学医院）★★★、莫瓦萨特大学医院★★、国际医疗中心★★★ | Mohammad Fathy Eissa、Khaled Bassim、Ahmed Salah Kamel、Sherif Ezzat |
| 妇产科/试管婴儿 | 尼罗巴德拉维医院★★、Bedaya试管婴儿医院★★、亚当国际医院★、纳达妇产医院★、萨拉姆国际医院（新开罗）★★★、国际医疗中心★★★ | Marwa Othman、Hagar Abdelgawad、Hisham Mamdouh Haggag、Hala Nabil M ElEmady |
| 儿科/儿外科 | 阿布雷什儿童医院（开罗大学）★★、57357儿童癌症医院★★★、Al Nas儿童医院★★、尼罗希望儿外科医院★、阿斯旺心脏中心（马格迪·雅各布基金会）★★★ | Mohamed Abdel Razek、Amr Fares、Saneya Fahmy、Ashraf sayed Kamel |
| 眼科 | 马格拉比眼科医院（开罗）★★★、瓦塔尼眼科医院★★、达尔欧云眼科医院★★、Roaya眼科中心★、Ebsar眼科中心★、亚历山大德国医院★★、亚历山大眼科医院★ | Abdelrahman Gaber、Tarek Maamoun、Ahmed Shalash、Mohamed Attya |
| 牙科/口腔颌面 | 卡斯尔艾尼医院（开罗大学医院）★★★、萨拉姆国际医院（新开罗）★★★、克利奥帕特拉医院★★★ | Shady Ali Hussien、Amr Akl、Khaled Mansour、Tarek moustafa |
| 耳鼻喉科 | 空军专科医院★★★、国际医疗中心★★★、萨拉姆国际医院（新开罗）★★★ | Heshame Mansour、Ayman Zakaria、Ahmed El Kharbotly、Ahmed Nabil Elsamanody |
| 皮肤科/整形/烧伤 | Ahl Masr烧伤医院★★、空军专科医院★★★、国际医疗中心★★★ | Mostafa Ahmed Hammam、Omar Salama、Assem Farag、Adel Emam |
| 泌尿外科/肾脏/肾移植 | 曼苏拉大学泌尿与肾脏中心★★★、莫瓦萨特大学医院★★、克利奥帕特拉医院★★★、萨拉姆国际医院（马阿迪）★★★、达尔福阿德医院（纳斯尔城）★★★ | Prof. Mohamed A. Ghoneim、Gamal abourjila、Mamdouh Roshdy、Sayda Ebrahim |
| 消化/肝病/肝移植 | 达尔福阿德医院（十月六日城）★★★、萨拉姆国际医院（马阿迪）★★★、国家肝病研究所（梅努菲亚大学）★★、曼苏拉大学消化外科中心★★、国家肝病与热带病研究所★ | Mohamed Aly Mokhles、Hatem Khalil Anwar、Rami Said Bayoumi、Ahmed Alzamzamy |
| 精神/心理 | 贝赫曼医院★★★、阿巴西亚精神卫生医院★ | reda mohamed ismail、Ghada Khalil、Mohamed Gamal AbdElghany Badr |
| 普外/内科/内分泌/呼吸 | 萨拉姆国际医院（马阿迪）★★★、沙特德国医院（开罗）★★★、克利奥帕特拉医院★★★、艾因夏姆斯大学医院（德默达什）★★★、卡斯尔艾尼医院（开罗大学医院）★★★ | Mohamed El Anany、Basma Moawad、Hesham Maged Hasan、Ashraf Okba |
| 器官移植（肝/肾/骨髓） | 达尔福阿德医院（十月六日城）★★★、达尔福阿德医院（纳斯尔城）★★★、沙特德国医院（开罗）★★★、曼苏拉大学泌尿与肾脏中心★★★、国家肝病研究所（梅努菲亚大学）★★、萨拉姆国际医院（马阿迪）★★★ | — |
| 外国人友好/急诊（英国使馆名单等） | 萨拉姆国际医院（马阿迪）★★★、英美医院★★、沙特德国医院（开罗）★★★、达尔福阿德医院（十月六日城）★★★、舒鲁克医院★★、古纳医院★★、亚历山大德国医院★★ | — |

说明：医生名录只覆盖 **开罗大区** Vezeeta 上的教授/副教授，按评价数和评分挑选，代表"口碑好、预约多"，不等于学术地位最高；很多顶尖老教授不在 Vezeeta 上。亚历山大等其他城市只有医院，没有医生。


> 📌 完整名录与就医须知已拆入同目录参考文件，使用 `load_skill(id="egypt-medical-guide", file=...)` 读取：
> - `references/hospitals.md`：开罗、吉萨、亚历山大、卢克索、红海等 76 家医院全量明细
> - `references/doctors-and-tips.md`：102 位医生评分/诊费/Vezeeta 链接及就医须知、回答边界
