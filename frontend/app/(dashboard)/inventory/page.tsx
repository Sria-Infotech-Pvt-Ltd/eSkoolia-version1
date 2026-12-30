"use client";
import { Banknote, Boxes, ClipboardList, Download, Store, Truck, Upload } from "lucide-react";
import { ErpTitle } from "@/components/common/ErpPage";
import { ErpSwitch } from "@/components/common/ErpSwitch";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ItemCategoryPanel } from "@/components/inventory/ItemCategoryPanel";
import { ItemStorePanel } from "@/components/inventory/ItemStorePanel";
import { SupplierPanel } from "@/components/inventory/SupplierPanel";
import { ItemPanel } from "@/components/inventory/ItemPanel";
import { ItemReceivePanel } from "@/components/inventory/ItemReceivePanel";
import { ItemIssuePanel } from "@/components/inventory/ItemIssuePanel";
import { ItemSellPanel } from "@/components/inventory/ItemSellPanel";

export default function InventoryPage() {
  const [activeTab, setActiveTab] = useState("categories");

  const tabs = [
    { id: "categories", label: "Categories", icon: Boxes },
    { id: "stores", label: "Stores", icon: Store },
    { id: "suppliers", label: "Suppliers", icon: Truck },
    { id: "items", label: "Items", icon: ClipboardList },
    { id: "receives", label: "Receives", icon: Download },
    { id: "issues", label: "Issues", icon: Upload },
    { id: "sales", label: "Sales", icon: Banknote },
  ];

  return (
    <div className="erp-frame erp-frame--solo">
      <ErpTitle title="School Inventory" sub="Items, stores and suppliers, and what comes in and goes out"
        tabs={<ErpSwitch label="Inventory" options={tabs} value={activeTab} onChange={setActiveTab} />} />

      <div>
        {activeTab === "categories" && <ItemCategoryPanel />}
        {activeTab === "stores" && <ItemStorePanel />}
        {activeTab === "suppliers" && <SupplierPanel />}
        {activeTab === "items" && <ItemPanel />}
        {activeTab === "receives" && <ItemReceivePanel />}
        {activeTab === "issues" && <ItemIssuePanel />}
        {activeTab === "sales" && <ItemSellPanel />}
      </div>
    </div>
  );
}
