package com.ledger.accounts;

import android.os.Bundle;
import android.view.WindowManager;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // FLAG_SECURE 挡住两件事：系统在「最近任务」里抓的缩略图，以及截屏/录屏。
        // WebView 的锁屏是靠 visibilitychange 触发的，那一下切后台和系统抓缩略图
        // 几乎是同时的，存在竞态——缩略图可能截到还没清干净的明文。
        // 代价是用户自己也没法截屏；这个应用里全是账号密码，宁可不能截。
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE,
                             WindowManager.LayoutParams.FLAG_SECURE);
        super.onCreate(savedInstanceState);
    }
}
