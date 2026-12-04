#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
往 sites.js 的分类段落末尾追加条目。

一条一条手写 hex 容易写错格式，这里用「分类 -> 条目」的映射批量插入，
插完由 test-sites.cjs 校验（重名、重域名、分类合法、颜色格式）。

用法：python tools/add-sites.py
"""
import io
import re

NEW = {
    "社交": [
        # 微信登录最常见的一批，邮箱类本身就是身份载体
        ("QQ邮箱", "mail.qq.com", "#12b7f5"),
        ("163邮箱", "mail.163.com", "#d93a2b"),
        ("126邮箱", "126.com", "#d93a2b"),
        ("阿里邮箱", "mail.aliyun.com", "#ff6a00"),
        ("视频号", "channels.weixin.qq.com", "#fa9d3b"),
        ("小红书", "", "#ff2442"),  # 注：已有
    ],
    "内容": [
        ("皮皮虾", "pipix.com", "#ff2d55"),
        ("最右", "izuiyou.com", "#ffd400"),
        ("懂球帝", "dongqiudi.com", "#1aad19"),
        ("AcFun", "acfun.cn", "#fd4c5d"),
        ("汽水音乐", "qishui.douyin.com", "#00f2ea"),
        ("腾讯动漫", "ac.qq.com", "#ff7a00"),
        ("百家号", "baijiahao.baidu.com", "#2932e1"),
        ("头条号", "mp.toutiao.com", "#f04142"),
        ("企鹅号", "om.qq.com", "#12b7f5"),
    ],
    "购物": [
        ("淘特", "taote.com", "#ff5000"),
        ("京东到家", "jddj.com", "#e1251b"),
        ("快手小店", "kwaishop.com", "#ff5000"),
        ("抖音商城", "jinritemai.com", "#fe2c55"),
        ("微店", "weidian.com", "#ff6b00"),
        ("有赞", "youzan.com", "#ff6b00"),
        ("大润发", "rt-mart.com", "#e60012"),
        ("物美", "wumart.com", "#e60012"),
        ("华润万家", "vanguard.com.cn", "#0072bc"),
        ("美菜", "meicai.cn", "#00b578"),
    ],
    "金融": [
        ("招商证券", "cmschina.com", "#e60012"),
        ("国泰君安", "gtja.com", "#005bac"),
        ("银河证券", "chinastock.com.cn", "#e60012"),
        ("广发证券", "gf.com.cn", "#e60012"),
        ("海通证券", "htsec.com", "#003f88"),
        ("蛋卷基金", "danjuanfunds.com", "#ff6b35"),
        ("随手记", "suishouji.com", "#ff6b00"),
        ("分期乐", "fenqile.com", "#ff6b00"),
        ("招联金融", "zhaolian.com", "#ff6b00"),
        ("马上消费金融", "msxf.com", "#e60012"),
        ("微众银行", "", "#1677ff"),  # 注：已有
        ("京东白条", "baitiao.jd.com", "#e1251b"),
        ("长桥证券", "longbridge.com", "#00c88c"),
        ("宁波银行", "nbcb.com.cn", "#005c9e"),
        ("南京银行", "njcb.com.cn", "#0055a5"),
        ("杭州银行", "hzbank.com.cn", "#005c9e"),
        ("上海银行", "bankofshanghai.com", "#005c9e"),
        ("北京银行", "bankofbeijing.com.cn", "#e60012"),
        ("江苏银行", "jsbchina.cn", "#005c9e"),
    ],
    "生活": [
        ("瑞幸咖啡", "luckincoffee.com", "#002a8d"),
        ("星巴克", "starbucks.com.cn", "#00704a"),
        ("麦当劳", "mcdonalds.com.cn", "#ffc72c"),
        ("肯德基", "kfc.com.cn", "#e4002b"),
        ("蜜雪冰城", "mxbc.com", "#ff0000"),
        ("奈雪的茶", "naixue.com", "#00a651"),
        ("海底捞", "haidilao.com", "#e60012"),
        ("Keep", "gotokeep.com", "#00d564"),
        ("薄荷健康", "boohee.com", "#00c9a7"),
        ("水滴筹", "shuidichou.com", "#1677ff"),
        ("阿里健康", "alijk.com", "#ff6a00"),
        ("京东健康", "jdh.com", "#e1251b"),
        ("58到家", "daojia.com", "#ff552e"),
        ("中国福利彩票", "cwl.gov.cn", "#e60012"),
    ],
    "出行": [
        ("中国国航", "airchina.com.cn", "#e60012"),
        ("东方航空", "ceair.com", "#0066b3"),
        ("南方航空", "csair.com", "#005bac"),
        ("海南航空", "hnair.com", "#e60012"),
        ("深圳航空", "shenzhenair.com", "#e60012"),
        ("吉祥航空", "juneyaoair.com", "#e60012"),
        ("如祺出行", "ruqi.com", "#00b578"),
        ("享道出行", "xiangdao.com", "#ff6b00"),
        ("途家", "tujia.com", "#00b578"),
        ("小猪短租", "xiaozhu.com", "#ff6b00"),
        ("一嗨租车", "ehai.com", "#e60012"),
        ("神州租车", "zuche.com", "#005bac"),
        ("极氪", "zeekrlife.com", "#000000"),
    ],
    "效率": [
        ("问卷星", "wjx.cn", "#00a0e9"),
        ("腾讯问卷", "wj.qq.com", "#12b7f5"),
        ("金数据", "jinshuju.net", "#ff6b00"),
        ("Teambition", "teambition.com", "#0066ff"),
        ("Worktile", "worktile.com", "#2b6cb0"),
        ("蓝湖", "lanhuapp.com", "#1677ff"),
        ("MasterGo", "mastergo.com", "#1677ff"),
        ("即时设计", "js.design", "#1677ff"),
        ("百度文库", "wenku.baidu.com", "#2932e1"),
        ("道客巴巴", "doc88.com", "#ff6b00"),
        ("泛微", "weaver.com.cn", "#e60012"),
        ("致远互联", "seeyon.com", "#e60012"),
        ("亿方云", "fangcloud.com", "#1677ff"),
    ],
    "工具": [
        ("美图秀秀", "meitu.com", "#ff4d8d"),
        ("黄油相机", "bybutter.com", "#ffd100"),
        ("360安全卫士", "360.cn", "#00a651"),
        ("火绒", "huorong.cn", "#e60012"),
        ("腾讯电脑管家", "guanjia.qq.com", "#12b7f5"),
        ("向日葵远程", "sunlogin.oray.com", "#0072bc"),
        ("ToDesk", "todesk.com", "#1677ff"),
        ("白描", "baimiaoapp.com", "#1677ff"),
        ("Forest", "forestapp.cc", "#00b578"),
        ("格式工厂", "pcfreetime.com", "#ff6b00"),
    ],
    "游戏": [
        ("4399", "4399.com", "#ff6b00"),
        ("7k7k", "7k7k.com", "#ffd100"),
        ("迷你世界", "mini1.cn", "#00b578"),
        ("球球大作战", "superpopgames.com", "#ff6b00"),
        ("蛋仔派对", "eggy.party", "#ffd100"),
        ("和平精英", "gp.qq.com", "#ff6b00"),
        ("王者荣耀", "pvp.qq.com", "#ffb400"),
        ("第五人格", "identityv.163.com", "#e60012"),
        ("微信小游戏", "game.weixin.qq.com", "#07c160"),
        ("好游快爆", "haoyoukuaibao.com", "#00b578"),
    ],
    "教育": [
        ("中国知网", "cnki.net", "#005bac"),
        ("万方数据", "wanfangdata.com.cn", "#e60012"),
        ("维普", "cqvip.com", "#005bac"),
        ("腾讯课堂", "ke.qq.com", "#12b7f5"),
        ("网易云课堂", "study.163.com", "#d93a2b"),
        ("扇贝", "shanbay.com", "#00b578"),
        ("墨墨背单词", "maimemo.com", "#ff6b00"),
        ("一起作业", "17zuoye.com", "#ff6b00"),
        ("小猿搜题", "yuanfudao.com", "#00b578"),
        ("考研帮", "kaoyan.com", "#e60012"),
        ("樊登读书", "fandengdushu.com", "#ff6b00"),
    ],
    "政务": [
        ("浙里办", "zjzwfw.gov.cn", "#e60012"),
        ("随申办", "shanghai.gov.cn", "#005bac"),
        ("粤省事", "gdzwfw.gov.cn", "#e60012"),
        ("i深圳", "sz.gov.cn", "#005bac"),
        ("北京通", "beijing.gov.cn", "#e60012"),
        ("电子社保卡", "mohrss.gov.cn", "#e60012"),
        ("国家反诈中心", "mps.gov.cn", "#e60012"),
        ("电子税务局", "chinatax.gov.cn", "#005bac"),
        ("发票查验", "inv-veri.chinatax.gov.cn", "#005bac"),
        ("国家移民管理局", "nia.gov.cn", "#005bac"),
    ],
}

# 明确标注「已有」的占位，插入前过滤掉
SKIP = {"小红书", "微众银行"}


def js_str(s):
	return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def main():
	path = "sites.js"
	src = io.open(path, encoding="utf-8", newline="").read()
	total = 0
	for cat, items in NEW.items():
		rows = [it for it in items if it[0] not in SKIP]
		if not rows:
			continue
		block = "".join("    [%s, %s, %s, %s],\n" % (js_str(n), js_str(d), js_str(cat), js_str(col))
		                for n, d, col in rows)
		marker = "    // ---------- %s ----------" % cat
		start = src.find(marker)
		if start < 0:
			raise SystemExit("找不到分类段落: " + cat)
		# 段落结束 = 下一条 // ---------- 或数组结尾
		after = src.find("    // ----------", start + len(marker))
		end = after if after > 0 else src.find("\n  ];", start)
		if end < 0:
			raise SystemExit("找不到段落结尾: " + cat)
		# 回退到上一行末（保留空行缩进）
		insert_at = src.rfind("\n", start, end) + 1
		src = src[:insert_at] + block + src[insert_at:]
		total += len(rows)
		print("%-4s +%d" % (cat, len(rows)))
	io.open(path, "w", encoding="utf-8", newline="").write(src)
	print("共追加 %d 条" % total)


if __name__ == "__main__":
	main()
