const express=require("express")
const Razorpay=require("razorpay")
const crypto=require("crypto")
const {addOrder,addOrderItems,updateOrderStatus} =require("../queries.js")
const verifyToken=require('../middleware/authMiddleware.js')
const frontendUrl =
  process.env.NODE_ENV === 'production'
    ? process.env.FRONTEND_URL_PROD
    : process.env.FRONTEND_URL;

const router=express.Router()
const razorpay_instance= new Razorpay({
    key_id:process.env.RAZORPAY_API_KEY,
    key_secret:process.env.RAZORPAY_API_SECRET
})

router.get("/",async(req,res)=>{
    res.send("Hello there")
})

router.post("/test-route",verifyToken,async(req,res)=>{
    try{
        const {amount,serviceCharge,items}=req.body
        console.log(amount)
        console.log(items)
        const pooledItems = Object.values(
            items.reduce((acc, { item_id, quantity }) => {
              acc[item_id] = acc[item_id] || { item_id, quantity: 0 };
              acc[item_id].quantity += quantity;
              return acc;
        }, {})
        );
        const { uid } = req.user;
        const totalAmount=Number(amount)+Number(serviceCharge)
        const options={
            amount:totalAmount*100,
            currency:"INR",
            transfers: [
                {
                  account: "acc_PsuCOFbliYs4vm",
                  amount: serviceCharge*100,
                  currency: "INR",
                  on_hold: false,
                },
            ],
            receipt:`receipt_${crypto.randomBytes(5).toString('hex').toUpperCase()}`
        }
        const order=await razorpay_instance.orders.create(options)
        await addOrder(order.id,uid,amount,serviceCharge)
        await addOrderItems(order.id,pooledItems)
        return res.status(200).json({
            success:true,
            order
        })
    }
    catch(error){
        console.error("Error creating order",error)
        return res.status(500).json({
            success:false,
            message:"Error creating order, please try again later"
        })
    }
})

router.get("/get-key",verifyToken,async(req,res)=>{
    return res.status(200).json({
        key:process.env.RAZORPAY_API_KEY
    })
})

router.post("/verification",async(req,res)=>{
    const {razorpay_payment_id,razorpay_order_id,razorpay_signature,error}=req.body
    console.log(razorpay_order_id,razorpay_payment_id)
    if (error) {
        console.log(error.message, "razorpay error")
        console.error("Payment failed:", error);
        return res.redirect(`${frontendUrl}/payment-failure`)
    }
    const verificationString=razorpay_order_id+"|"+razorpay_payment_id
    const expectedSignature=crypto.createHmac("sha256",process.env.RAZORPAY_API_SECRET).update(verificationString.toString()).digest("hex")
    if(razorpay_signature===expectedSignature){
        try{
            console.log("payment successfull")
            await updateOrderStatus(razorpay_order_id,"PAID");
            console.log("payment successfull 2")
            return res.redirect(`${frontendUrl}/receipts`)
        }
        catch(error){
            console.error(`Error updating status in database, refund for order with order_id: ${razorpay_order_id}, payment_id:${razorpay_payment_id}`
                ,error.message
            )
            return res.redirect(`${frontendUrl}/payment-failure`)
        }
    }
    else{
        res.status(404).json({
            success:false
        })
    }
    res.status(200).json({
        success:true
    })
})

module.exports = router;